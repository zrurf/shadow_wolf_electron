/// Facade入口 - 整合HTTP、WebSocket、WebRTC三种连接方式

import { createHttpServer } from './http.js'
import type { FastifyInstance } from 'fastify'
import { createWsServer, setWebviewControllerFactory, setSignalHandler, sendWsMessage, getWsConnection, WsMessageType } from './ws.js'
import type { SignalHandler } from './ws.js'
import { WebrtcSession } from './webrtc.js'
import type { WebviewInstance } from '../webview/webview.js'
import { getSession, updateSession } from '../session/index.js'
import { config } from '../config/index.js'

/// 活跃的WebRTC会话
const activeWebrtcSessions = new Map<string, WebrtcSession>()

/// 活跃的WebviewInstance
const activeWebviews = new Map<string, WebviewInstance>()

/// 注册WebviewInstance
export function registerWebview(sessionId: string, webview: WebviewInstance): void {
    activeWebviews.set(sessionId, webview)
}

/// 注销WebviewInstance
export function unregisterWebview(sessionId: string): void {
    activeWebviews.delete(sessionId)
}

/// 注册WebviewController工厂
setWebviewControllerFactory((sessionId: string) => {
    const webview = activeWebviews.get(sessionId)
    if (!webview || webview.closed) return null
    return {
        executeJavaScript: (code: string) => webview.executeJavaScript(code),
        setCookies: (cookies: any) => webview.setCookies(cookies),
        setTouchEmulation: (enabled: boolean) => webview.setTouchEmulation(enabled),
    }
})

/// 注册WebRTC信令处理器
setSignalHandler(((sessionId: string, type: 'offer' | 'ice-candidate' | 'client-answer' | 'disconnect', data: any, userId: string) => {
    const session = getSession(userId, sessionId)
    if (!session && type !== 'disconnect') return

    if (type === 'offer') {
        handleWebrtcOffer(sessionId, data, userId)
    } else if (type === 'ice-candidate') {
        handleWebrtcIceCandidate(sessionId, data)
    } else if (type === 'client-answer') {
        handleWebrtcClientAnswer(sessionId, data)
    } else if (type === 'disconnect') {
        handleWebrtcDisconnect(sessionId)
    }
}) as SignalHandler)

/// 处理WebRTC Offer
async function handleWebrtcOffer(sessionId: string, _offerData: any, userId: string): Promise<void> {
    const ws = getWsConnection(sessionId)
    if (!ws) {
        console.warn(`[WebRTC] 未找到session ${sessionId}的WS连接`)
        return
    }

    const webview = activeWebviews.get(sessionId)
    if (!webview || webview.closed) {
        console.warn(`[WebRTC] session ${sessionId}的Webview不可用, registered=${activeWebviews.has(sessionId)}, closed=${webview?.closed}`)
        sendWsMessage(ws, { type: WsMessageType.Error, sessionId, data: 'Webview not available' })
        return
    }

    try {
        let webrtcSession = activeWebrtcSessions.get(sessionId)
        if (!webrtcSession) {
            webrtcSession = new WebrtcSession(sessionId, webview)

            // 启动编码管线
            const session = getSession(userId, sessionId)
            await webrtcSession.startEncoder(session?.width ?? config.default_width, session?.height ?? config.default_height)

            // 注册输入事件回调
            webrtcSession.onInput((event) => {
                forwardInputToWebview(webview, event)
            })

            // 更新session状态
            updateSession(userId, sessionId, { state: 'running' })

            activeWebrtcSessions.set(sessionId, webrtcSession)
        }

        // 创建Offer（服务器端作为发起方）
        const offer = await webrtcSession.createOffer()

        sendWsMessage(ws, {
            type: WsMessageType.SignalAnswer,
            sessionId,
            data: offer,
        })
    } catch (err) {
        sendWsMessage(ws, {
            type: WsMessageType.Error,
            sessionId,
            data: err instanceof Error ? err.message : String(err),
        })
    }
}

/// 处理WebRTC ICE候选
async function handleWebrtcIceCandidate(sessionId: string, candidateData: any): Promise<void> {
    const webrtcSession = activeWebrtcSessions.get(sessionId)
    if (!webrtcSession) return

    try {
        await webrtcSession.addIceCandidate(candidateData)
    } catch {
        // 忽略ICE候选添加错误
    }
}

/// 处理客户端Answer SDP
async function handleWebrtcClientAnswer(sessionId: string, data: any): Promise<void> {
    const webrtcSession = activeWebrtcSessions.get(sessionId)
    if (!webrtcSession) return

    try {
        // 设置客户端的Answer SDP
        if (data.sdp) {
            await webrtcSession.handleAnswer(data.sdp)
        }
        // 添加客户端的ICE候选
        if (data.iceCandidates && Array.isArray(data.iceCandidates)) {
            for (const candidate of data.iceCandidates) {
                await webrtcSession.addIceCandidate(candidate)
            }
        }
    } catch (err) {
        console.error('处理客户端Answer失败:', err)
    }
}

/// 处理客户端断开连接
async function handleWebrtcDisconnect(sessionId: string): Promise<void> {
    const session = activeWebrtcSessions.get(sessionId)
    if (session) {
        console.log(`[WebRTC] 客户端断开，关闭session ${sessionId}的WebRTC会话`)
        await session.close()
        activeWebrtcSessions.delete(sessionId)
    }
}

/// 将输入事件转发到WebviewInstance（委托给webview统一分发）
function forwardInputToWebview(webview: WebviewInstance, event: any): void {
    webview.dispatchInputEvent(event)
}

/// 关闭指定session的WebRTC会话
export async function closeWebrtcSession(sessionId: string): Promise<void> {
    const session = activeWebrtcSessions.get(sessionId)
    if (session) {
        await session.close()
        activeWebrtcSessions.delete(sessionId)
    }
}

/// 创建并启动所有服务
export async function startAllServices(): Promise<FastifyInstance> {
    const fastify = createHttpServer()

    // 创建WebSocket服务器 (挂载到HTTP服务器)
    createWsServer(fastify.server!)

    // 启动HTTP服务器
    try {
        await fastify.listen({ host: config.http_host, port: config.http_port })
    } catch (err) {
        fastify.log.error(err)
        process.exit(1)
    }

    return fastify
}
