import { WebSocketServer, WebSocket } from 'ws'
import { Encoder, Decoder } from 'cbor-x'
import { verifyToken, getUserId } from '../auth/index.js'
import { getSession } from '../session/index.js'
import { config } from '../config/index.js'

/// WebSocket消息类型
export enum WsMessageType {
    /// 认证 (客户端→服务器)
    Auth = 0,
    /// 认证结果 (服务器→客户端)
    AuthResult = 1,
    /// 设置Cookie (客户端→服务器)
    SetCookie = 2,
    /// 执行JavaScript (客户端→服务器)
    ExecuteJs = 3,
    /// JavaScript执行结果 (服务器→客户端)
    JsResult = 4,
    /// WebRTC信令 - Offer (客户端→服务器)
    SignalOffer = 5,
    /// WebRTC信令 - Answer (服务器→客户端)
    SignalAnswer = 6,
    /// WebRTC信令 - ICE候选 (双向)
    SignalIceCandidate = 7,
    /// 错误 (服务器→客户端)
    Error = 8,
    /// WebRTC信令 - 客户端Answer (客户端→服务器)
    SignalClientAnswer = 9,
    /// 导航：后退
    NavBack = 10,
    /// 导航：前进
    NavForward = 11,
    /// 导航：刷新
    NavRefresh = 12,
    /// 导航：跳转URL
    NavToUrl = 13,
    /// 当前URL通知 (服务器→客户端)
    CurrentUrl = 14,
    /// 切换触摸模拟 (客户端→服务器)
    ToggleTouchEmulation = 15,
}

/// WS消息格式 (CBOR编码)
export interface WsMessage {
    type: WsMessageType
    sessionId?: string
    data?: any
}

/// WebviewInstance接口 (由session manager提供)
export interface IWebviewController {
    executeJavaScript(code: string): Promise<any>
    setCookies(cookies: any): Promise<void>
    setTouchEmulation(enabled: boolean): void
}

/// WebRTC信令处理函数类型
export type SignalHandler = (sessionId: string, type: 'offer' | 'ice-candidate' | 'client-answer' | 'disconnect', data: any, userId: string) => void

/// 连接认证状态
interface ClientState {
    authenticated: boolean
    userId: string | null
}

// CBOR编解码器 - 复用实例（与客户端保持一致，使用标准CBOR）
const encoder = new Encoder({ useRecords: false })
const decoder = new Decoder({ useRecords: false })

// 活跃连接 Map<sessionId, WebSocket>
const activeConnections = new Map<string, WebSocket>()

// WebviewController工厂
let webviewControllerFactory: ((sessionId: string) => IWebviewController | null) | null = null

// WebRTC信令处理器
let signalHandler: SignalHandler | null = null

/// 注册WebviewController工厂
export function setWebviewControllerFactory(factory: (sessionId: string) => IWebviewController | null): void {
    webviewControllerFactory = factory
}

/// 注册WebRTC信令处理器
export function setSignalHandler(handler: SignalHandler): void {
    signalHandler = handler
}

/// 获取指定session的WebSocket连接
export function getWsConnection(sessionId: string): WebSocket | undefined {
    return activeConnections.get(sessionId)
}

/// 编码并发送WS消息
export function sendWsMessage(ws: WebSocket, message: WsMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return
    const encoded = encoder.encode(message)
    ws.send(encoded)
}

/// 创建WebSocket服务器
export function createWsServer(httpServer: import('http').Server): WebSocketServer {
    const wss = new WebSocketServer({
        server: httpServer,
        path: config.ws_path
    })

    wss.on('connection', (ws) => {
        const clientState: ClientState = {
            authenticated: false,
            userId: null
        }

        ws.on('message', async (raw: Buffer) => {
            let message: WsMessage
            try {
                message = decoder.decode(raw) as WsMessage
            } catch {
                sendWsMessage(ws, { type: WsMessageType.Error, data: 'Invalid message format' })
                return
            }

            // 未认证时只允许Auth消息
            if (!clientState.authenticated) {
                if (message.type !== WsMessageType.Auth) {
                    sendWsMessage(ws, { type: WsMessageType.Error, data: 'Authentication required' })
                    ws.close(4001, 'Authentication required')
                    return
                }

                await handleAuth(ws, clientState, message)
                return
            }

            // 已认证，处理各类消息
            try {
                switch (message.type) {
                    case WsMessageType.SetCookie:
                        await handleSetCookie(ws, clientState, message)
                        break
                    case WsMessageType.ExecuteJs:
                        await handleExecuteJs(ws, clientState, message)
                        break
                    case WsMessageType.SignalOffer:
                        handleSignalOffer(ws, clientState, message)
                        break
                    case WsMessageType.SignalIceCandidate:
                        handleSignalIceCandidate(ws, clientState, message)
                        break
                    case WsMessageType.SignalClientAnswer:
                        handleSignalClientAnswer(ws, clientState, message)
                        break
                    case WsMessageType.NavBack:
                        await handleNavBack(ws, clientState, message)
                        break
                    case WsMessageType.NavForward:
                        await handleNavForward(ws, clientState, message)
                        break
                    case WsMessageType.NavRefresh:
                        await handleNavRefresh(ws, clientState, message)
                        break
                    case WsMessageType.NavToUrl:
                        await handleNavToUrl(ws, clientState, message)
                        break
                    case WsMessageType.ToggleTouchEmulation:
                        await handleToggleTouchEmulation(ws, clientState, message)
                        break
                    default:
                        sendWsMessage(ws, { type: WsMessageType.Error, data: `Unknown message type: ${message.type}` })
                }
            } catch (err) {
                sendWsMessage(ws, { type: WsMessageType.Error, data: err instanceof Error ? err.message : String(err) })
            }
        })

        ws.on('close', () => {
            // 清理连接映射
            for (const [sessionId, socket] of activeConnections) {
                if (socket === ws) {
                    activeConnections.delete(sessionId)
                    // 通知信令处理器清理WebRTC会话
                    signalHandler?.(sessionId, 'disconnect', null, clientState.userId ?? '')
                    break
                }
            }
        })

        ws.on('error', () => {
            // 连接异常时清理
            for (const [sessionId, socket] of activeConnections) {
                if (socket === ws) {
                    activeConnections.delete(sessionId)
                    signalHandler?.(sessionId, 'disconnect', null, clientState.userId ?? '')
                    break
                }
            }
        })
    })

    return wss
}

/// 处理认证消息
async function handleAuth(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const token = message.data as string
    if (!token || typeof token !== 'string') {
        sendWsMessage(ws, { type: WsMessageType.AuthResult, data: { success: false, error: 'Token required' } })
        setTimeout(() => ws.close(4003, 'Auth failed'), 1000)
        return
    }

    const payload = await verifyToken(token)
    if (!payload) {
        sendWsMessage(ws, { type: WsMessageType.AuthResult, data: { success: false, error: 'Invalid token' } })
        setTimeout(() => ws.close(4003, 'Auth failed'), 1000)
        return
    }

    const userId = getUserId(payload)
    if (!userId) {
        sendWsMessage(ws, { type: WsMessageType.AuthResult, data: { success: false, error: 'Cannot extract user ID' } })
        setTimeout(() => ws.close(4003, 'Auth failed'), 1000)
        return
    }

    clientState.authenticated = true
    clientState.userId = userId

    sendWsMessage(ws, { type: WsMessageType.AuthResult, data: { success: true } })
}

/// 处理SetCookie消息
async function handleSetCookie(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return
    }

    // 验证session归属
    const session = getSession(clientState.userId!, sessionId)
    if (!session) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Session not found' })
        return
    }

    const controller = webviewControllerFactory?.(sessionId)
    if (!controller) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Webview not available' })
        return
    }

    await controller.setCookies(message.data)
}

/// 处理ExecuteJs消息
async function handleExecuteJs(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return
    }

    // 验证session归属
    const session = getSession(clientState.userId!, sessionId)
    if (!session) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Session not found' })
        return
    }

    const { code, requestId } = message.data as { code: string; requestId: string }
    if (!code || !requestId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'code and requestId required' })
        return
    }

    const controller = webviewControllerFactory?.(sessionId)
    if (!controller) {
        sendWsMessage(ws, { type: WsMessageType.JsResult, sessionId, data: { requestId, error: 'Webview not available' } })
        return
    }

    try {
        const result = await controller.executeJavaScript(code)
        sendWsMessage(ws, { type: WsMessageType.JsResult, sessionId, data: { requestId, result } })
    } catch (err) {
        sendWsMessage(ws, {
            type: WsMessageType.JsResult,
            sessionId,
            data: { requestId, error: err instanceof Error ? err.message : String(err) }
        })
    }
}

/// 处理SignalOffer消息
function handleSignalOffer(ws: WebSocket, clientState: ClientState, message: WsMessage): void {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return
    }

    // 注册连接到session
    activeConnections.set(sessionId, ws)

    if (!signalHandler) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Signal handler not registered' })
        return
    }

    signalHandler(sessionId, 'offer', message.data, clientState.userId!)
}

/// 处理SignalIceCandidate消息
function handleSignalIceCandidate(ws: WebSocket, clientState: ClientState, message: WsMessage): void {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return
    }

    if (!signalHandler) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Signal handler not registered' })
        return
    }

    signalHandler(sessionId, 'ice-candidate', message.data, clientState.userId!)
}

/// 处理SignalClientAnswer消息
function handleSignalClientAnswer(ws: WebSocket, clientState: ClientState, message: WsMessage): void {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return
    }

    if (!signalHandler) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Signal handler not registered' })
        return
    }

    signalHandler(sessionId, 'client-answer', message.data, clientState.userId!)
}

/// 导航：后退
async function handleNavBack(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const controller = getController(ws, clientState, message)
    if (!controller) return
    await controller.executeJavaScript('history.back()')
}

/// 导航：前进
async function handleNavForward(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const controller = getController(ws, clientState, message)
    if (!controller) return
    await controller.executeJavaScript('history.forward()')
}

/// 导航：刷新
async function handleNavRefresh(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const controller = getController(ws, clientState, message)
    if (!controller) return
    await controller.executeJavaScript('location.reload()')
}

/// 导航：跳转URL
async function handleNavToUrl(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const controller = getController(ws, clientState, message)
    if (!controller) return
    const url = (message.data as any)?.url
    if (!url || typeof url !== 'string') {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'url required' })
        return
    }
    await controller.executeJavaScript(`location.href = ${JSON.stringify(url)}`)
}

/// 切换触摸模拟
async function handleToggleTouchEmulation(ws: WebSocket, clientState: ClientState, message: WsMessage): Promise<void> {
    const controller = getController(ws, clientState, message)
    if (!controller) return
    const enabled = (message.data as any)?.enabled === true
    controller.setTouchEmulation(enabled)
}

/// 获取controller并根据session验证
function getController(ws: WebSocket, clientState: ClientState, message: WsMessage): IWebviewController | null {
    const sessionId = message.sessionId
    if (!sessionId) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'sessionId required' })
        return null
    }
    const session = getSession(clientState.userId!, sessionId)
    if (!session) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Session not found' })
        return null
    }
    const controller = webviewControllerFactory?.(sessionId)
    if (!controller) {
        sendWsMessage(ws, { type: WsMessageType.Error, data: 'Webview not available' })
        return null
    }
    return controller
}
