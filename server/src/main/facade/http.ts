import Fastify, { FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import staticPlugin from '@fastify/static'
import { existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { verifyToken, getUserId, isAdmin, extractBearerToken } from '../auth/index.js'
import {
    createSession,
    getSession,
    listSessions,
    updateSession,
    deleteSession,
    SessionInfo,
    CreateSessionOptions
} from '../session/index.js'
import { startSessionWebview, stopSessionWebview } from '../index.js'

declare module 'fastify' {
    interface FastifyRequest {
        userId: string
        userIsAdmin: boolean
    }
}

/// 无需鉴权的路由
const PUBLIC_ROUTES = ['/health', '/api/auth/verify']

export function createHttpServer(): FastifyInstance {
    const fastify = Fastify({
        logger: true
    })

    // 注册CORS插件
    fastify.register(cors, {
        origin: true,
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        credentials: true,
    })

    // JWT authentication hook - skip for public routes and static files
    fastify.addHook('onRequest', async (request, reply) => {
        // 公开路由无需鉴权
        if (PUBLIC_ROUTES.some(route => request.url === route || request.url.startsWith(route + '/'))) {
            return
        }

        // 非API路由（静态文件、HTML页面等）无需鉴权
        if (!request.url.startsWith('/api/')) {
            return
        }

        const token = extractBearerToken(request.headers.authorization)
        if (!token) {
            reply.code(401).send({ error: 'Unauthorized: missing or malformed token' })
            return
        }

        const payload = await verifyToken(token)
        if (!payload) {
            reply.code(401).send({ error: 'Unauthorized: invalid token' })
            return
        }

        const userId = getUserId(payload)
        if (!userId) {
            reply.code(401).send({ error: 'Unauthorized: invalid token payload' })
            return
        }

        request.userId = userId
        request.userIsAdmin = isAdmin(payload)
    })

    // Health check (no auth required)
    fastify.get('/health', async () => {
        return { status: 'ok' }
    })

    // JWT Token 校验接口 (no auth required, validates token in body)
    fastify.post<{
        Body: { token?: string }
        Reply: { valid: boolean; user_id?: string; is_admin?: boolean; error?: string }
    }>('/api/auth/verify', async (request, reply) => {
        const token = request.body?.token
        if (!token || typeof token !== 'string') {
            reply.code(400).send({ valid: false, error: 'Token required' })
            return
        }

        const payload = await verifyToken(token)
        if (!payload) {
            reply.code(200).send({ valid: false, error: 'Invalid token' })
            return
        }

        const userId = getUserId(payload)
        if (!userId) {
            reply.code(200).send({ valid: false, error: 'Cannot extract user ID' })
            return
        }

        reply.code(200).send({
            valid: true,
            user_id: userId,
            is_admin: isAdmin(payload),
        })
    })

    // POST /api/sessions - Create a new session
    fastify.post<{
        Body: CreateSessionOptions
        Reply: SessionInfo | { error: string }
    }>('/api/sessions', async (request, reply) => {
        try {
            const session = createSession(request.userId, request.body)

            // 同步启动WebviewInstance，等待完成后返回running状态
            try {
                await startSessionWebview(session.id, request.userId)
            } catch (err) {
                console.error(`[HTTP] 启动Webview失败 (session=${session.id}):`, err)
                // 启动失败时回滚session
                deleteSession(request.userId, session.id)
                reply.code(500).send({ error: `启动Webview失败: ${err instanceof Error ? err.message : String(err)}` })
                return
            }

            // 重新获取session（状态已更新为running）
            const updatedSession = getSession(request.userId, session.id)
            reply.code(201).send(updatedSession ?? session)
        } catch (err) {
            request.log.error(err)
            reply.code(500).send({ error: 'Internal server error' })
        }
    })

    // GET /api/sessions - List sessions
    fastify.get<{
        Reply: SessionInfo[] | { error: string }
    }>('/api/sessions', async (request, reply) => {
        try {
            const sessions = listSessions(request.userId)
            reply.code(200).send(sessions)
        } catch (err) {
            request.log.error(err)
            reply.code(500).send({ error: 'Internal server error' })
        }
    })

    // GET /api/sessions/:sessionId - Get session details
    fastify.get<{
        Params: { sessionId: string }
        Reply: SessionInfo | { error: string }
    }>('/api/sessions/:sessionId', async (request, reply) => {
        try {
            const session = getSession(request.userId, request.params.sessionId)
            if (!session) {
                reply.code(404).send({ error: 'Session not found' })
                return
            }
            reply.code(200).send(session)
        } catch (err) {
            request.log.error(err)
            reply.code(500).send({ error: 'Internal server error' })
        }
    })

    // PATCH /api/sessions/:sessionId - Update session
    fastify.patch<{
        Params: { sessionId: string }
        Body: Partial<Pick<SessionInfo, 'name' | 'state' | 'width' | 'height' | 'max_frame_rate' | 'initial_url' | 'user_agent'>>
        Reply: SessionInfo | { error: string }
    }>('/api/sessions/:sessionId', async (request, reply) => {
        try {
            const session = updateSession(request.userId, request.params.sessionId, request.body)
            if (!session) {
                reply.code(404).send({ error: 'Session not found' })
                return
            }

            // 处理状态变更
            if (request.body.state === 'running') {
                startSessionWebview(session.id, request.userId).catch((err) => {
                    console.error(`[HTTP] 启动Webview失败 (session=${session.id}):`, err)
                })
            } else if (request.body.state === 'stopped') {
                stopSessionWebview(session.id, request.userId).catch((err) => {
                    console.error(`[HTTP] 停止Webview失败 (session=${session.id}):`, err)
                })
            }

            reply.code(200).send(session)
        } catch (err) {
            request.log.error(err)
            reply.code(500).send({ error: 'Internal server error' })
        }
    })

    // DELETE /api/sessions/:sessionId - Delete session
    fastify.delete<{
        Params: { sessionId: string }
        Reply: void | { error: string }
    }>('/api/sessions/:sessionId', async (request, reply) => {
        try {
            const deleted = deleteSession(request.userId, request.params.sessionId)
            if (!deleted) {
                reply.code(404).send({ error: 'Session not found' })
                return
            }
            reply.code(204).send()
        } catch (err) {
            request.log.error(err)
            reply.code(500).send({ error: 'Internal server error' })
        }
    })

    // ─── 静态文件服务（客户端页面） ──────────────────────────────
    // 如果客户端构建产物存在，则提供静态文件服务
    // prebuild 脚本会将 client/dist 复制到 out/client/dist, 确保 dev 和 prod 一致
    const clientDistPath = resolve(__dirname, '../client/dist')
    if (existsSync(clientDistPath)) {
        fastify.register(staticPlugin, {
            root: clientDistPath,
            prefix: '/',
            wildcard: false,
        })

        // SPA回退：未匹配的路由返回 index.html（用于 manager 页面）
        // view.html 直接匹配静态文件
        fastify.setNotFoundHandler(async (_request, reply) => {
            const indexPath = join(clientDistPath, 'index.html')
            if (existsSync(indexPath)) {
                reply.type('text/html').sendFile('index.html')
            } else {
                reply.code(404).send({ error: 'Not found' })
            }
        })
    }

    return fastify
}
