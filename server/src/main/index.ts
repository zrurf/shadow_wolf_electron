import { app } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { registerMediabunnyServer } from '@mediabunny/server'
import { initAuth } from './auth/index.js'
import { initSessionStore, listRunningSessions, updateSession } from './session/index.js'
import { startAllServices, registerWebview, unregisterWebview, closeWebrtcSession } from './facade/server.js'
import { sendWsMessage, getWsConnection, WsMessageType } from './facade/ws.js'
import { WebviewInstance } from './webview/webview.js'
import { getSession, deleteSession } from './session/index.js'

// 初始化Mediabunny服务端
registerMediabunnyServer()

// Electron初始化完成后启动服务
app.whenReady().then(async () => {
    electronApp.setAppUserModelId('io.github.zrurf.shadow_wolf_worker')

    // 初始化JWT鉴权
    await initAuth()

    // 初始化Session存储
    initSessionStore()

    // 启动所有服务 (HTTP + WebSocket)
    await startAllServices()

    // 恢复之前running状态的session
    await restoreRunningSessions()

    // 默认打开或关闭DevTools
    app.on('browser-window-created', (_, window) => {
        optimizer.watchWindowShortcuts(window)
    })
})

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

// ─── Session与WebviewInstance的桥接 ────────────────────────────

/// 恢复之前running状态的session（服务器重启后调用）
async function restoreRunningSessions(): Promise<void> {
    const sessions = listRunningSessions()
    if (sessions.length === 0) return

    console.log(`[恢复] 发现${sessions.length}个待恢复的session，正在恢复...`)

    for (const session of sessions) {
        // 先标记为恢复中，让客户端看到状态变化
        updateSession(session.user_id, session.id, { state: 'recovering' })
        try {
            await startSessionWebview(session.id, session.user_id)
            console.log(`[恢复] session ${session.id} 恢复成功`)
        } catch (err) {
            console.error(`[恢复] session ${session.id} 恢复失败:`, err)
            updateSession(session.user_id, session.id, { state: 'error' })
        }
    }
}

/// 启动一个session的Webview
export async function startSessionWebview(sessionId: string, userId: string): Promise<void> {
    const sessionInfo = getSession(userId, sessionId)
    if (!sessionInfo) {
        throw new Error(`Session ${sessionId} not found`)
    }

    const webview = new WebviewInstance({
        session_id: sessionInfo.id,
        width: sessionInfo.width,
        height: sessionInfo.height,
        max_frame_rate: sessionInfo.max_frame_rate,
        cookies: [],
        user_agent: sessionInfo.user_agent || undefined as any,
        initial_url: sessionInfo.initial_url || 'about:blank',
        onNavigation: (url: string) => {
            const ws = getWsConnection(sessionId)
            if (ws) {
                sendWsMessage(ws, { type: WsMessageType.CurrentUrl, sessionId, data: { url } })
            }
        },
    })

    // 启动Webview（先启动再注册，避免启动失败时残留注册）
    await webview.start()

    // 注册到facade
    registerWebview(sessionId, webview)

    // 更新session状态
    updateSession(userId, sessionId, { state: 'running' })
}

/// 停止一个session的Webview
export async function stopSessionWebview(sessionId: string, userId: string): Promise<void> {
    // 关闭WebRTC会话
    await closeWebrtcSession(sessionId)

    // 注销Webview
    unregisterWebview(sessionId)

    // 更新session状态
    updateSession(userId, sessionId, { state: 'stopped' })
}

/// 删除一个session（包括关闭Webview）
export async function removeSession(sessionId: string, userId: string): Promise<void> {
    await stopSessionWebview(sessionId, userId)
    deleteSession(userId, sessionId)
}
