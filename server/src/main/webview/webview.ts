import { BrowserWindow } from 'electron'
import { join } from 'path'
import { existsSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { CookieExchangeSet, exchangeCookie2ElectronCookie } from '../model/cookie.js'

export interface WebviewOptions {
    session_id: string
    width: number
    height: number
    max_frame_rate: number
    cookies: CookieExchangeSet
    user_agent: string
    initial_url: string
    /// 导航回调：浏览器URL变更时触发
    onNavigation?: (url: string) => void
    /// 是否启用触摸模拟（CDP Emulation.setTouchEmulationEnabled）
    touch_emulation?: boolean
}

/// Paint事件数据 - CPU渲染的位图
export interface PaintEventData {
    /// BGRA像素数据 (Uint8Array)
    data: Uint8Array
    /// 完整帧宽度
    width: number
    /// 完整帧高度
    height: number
}

/// Paint回调类型
export type PaintCallback = (data: PaintEventData) => void

/// 将 DOM code 映射为 Windows 虚拟键码（VK）
/// 用于 CDP Input.dispatchKeyEvent，确保非可打印键（方向键等）正确识别
function codeToVK(code: string): number {
    if (code.startsWith('Key') && code.length === 4) return 65 + (code.charCodeAt(3) - 65)
    if (code.startsWith('Digit') && code.length === 6) return 48 + parseInt(code.charAt(5))
    if (code.startsWith('Numpad') && code.length === 7) return 96 + parseInt(code.charAt(6))
    if (/^F\d+$/.test(code) && code.length <= 3) return 112 + parseInt(code.slice(1)) - 1
    const m: Record<string, number> = {
        Enter: 13, Tab: 9, Space: 32, Backspace: 8, Delete: 46, Escape: 27,
        ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
        Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45,
        CapsLock: 20, NumLock: 144, PrintScreen: 44,
        ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163,
        AltLeft: 164, AltRight: 165, MetaLeft: 91, MetaRight: 92, ContextMenu: 93,
        Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190,
        Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220,
        BracketRight: 221, Quote: 222, IntlBackslash: 226,
    }
    return m[code] ?? 0
}

/// 将修饰键数组转为 CDP 位域 (Alt=1, Ctrl=2, Meta=4, Shift=8)
function modifiersToCDP(mods: string[]): number {
    let bits = 0
    for (const m of mods) {
        switch (m) {
            case 'alt': bits |= 1; break
            case 'control': bits |= 2; break
            case 'meta': bits |= 4; break
            case 'shift': bits |= 8; break
        }
    }
    return bits
}

/// Webview实例 - 封装BrowserWindow的生命周期管理
export class WebviewInstance {
    private wnd: BrowserWindow | null = null
    private _sessionId: string
    private _options: WebviewOptions
    private _paintCallback: PaintCallback | null = null
    private _closed = false
    /// webview实际内容尺寸（paint帧尺寸），与BrowserWindow外部尺寸不同
    private _contentWidth = 0
    private _contentHeight = 0

    constructor(options: WebviewOptions) {
        this._sessionId = options.session_id
        this._options = options
    }

    /// Session ID
    get sessionId(): string {
        return this._sessionId
    }

    /// 是否已关闭
    get closed(): boolean {
        return this._closed
    }

    /// BrowserWindow实例 (可能为null)
    get window(): BrowserWindow | null {
        return this.wnd
    }

    /// webview实际内容宽度（来自paint帧）
    get contentWidth(): number {
        return this._contentWidth
    }

    /// webview实际内容高度（来自paint帧）
    get contentHeight(): number {
        return this._contentHeight
    }

    /// 将客户端输入的"会话坐标系"坐标转换为webview内部坐标
    /// 编码器会将paint帧缩放到session配置尺寸，但webview接收坐标时
    /// 使用的是实际内容坐标系（通常略小于指定尺寸，由于窗口边框等）
    toWebviewCoords(sessionX: number, sessionY: number): { x: number; y: number } {
        if (this._contentWidth === 0 || this._contentHeight === 0) {
            return { x: sessionX, y: sessionY }
        }
        return {
            x: Math.round(sessionX * this._contentWidth / this._options.width),
            y: Math.round(sessionY * this._contentHeight / this._options.height),
        }
    }

    /// 设置paint回调 - 每帧渲染时调用
    onPaint(callback: PaintCallback): void {
        this._paintCallback = callback
    }

    /// 启动Webview
    async start(): Promise<void> {
        if (this.wnd) {
            throw new Error(`Webview ${this._sessionId} already started`)
        }

        // 检查preload脚本是否存在
        const preloadPath = join(__dirname, '../preload/index.mjs')
        const hasPreload = existsSync(preloadPath)

        const webPreferences: Electron.WebPreferences = {
            partition: this._options.session_id,
            offscreen: true,
            nodeIntegration: false,
            contextIsolation: true,
        }

        if (hasPreload) {
            webPreferences.preload = preloadPath
        }

        this.wnd = new BrowserWindow({
            width: this._options.width,
            height: this._options.height,
            show: false,
            frame: false,
            useContentSize: true,
            autoHideMenuBar: true,
            webPreferences,
        })

        // 显式设置内容尺寸，确保offscreen窗口使用正确的分辨率
        this.wnd.setContentSize(this._options.width, this._options.height)

        this.wnd.webContents.setFrameRate(this._options.max_frame_rate)

        // 阻止打开新窗口，改为在当前webview中导航
        this.wnd.webContents.setWindowOpenHandler(({ url }) => {
            if (url && url !== 'about:blank' && !url.startsWith('javascript:')) {
                try { this.wnd?.loadURL(url) } catch { /* ignore */ }
            }
            return { action: 'deny' }
        })

        // 监听导航事件，同步URL到客户端
        const onNav = () => {
            try {
                const url = this.wnd?.webContents.getURL()
                if (url && this._options.onNavigation) {
                    this._options.onNavigation(url)
                }
            } catch { /* ignore */ }
        }
        this.wnd.webContents.on('did-navigate', onNav)
        this.wnd.webContents.on('did-navigate-in-page', onNav)

        // 页面加载完成后，若已启用触摸模拟则注入CSS
        this.wnd.webContents.on('did-finish-load', () => {
            if (this._touchEmulation) {
                this.injectTouchCSS()
            }
        })

        // 预附加 CDP 调试器（键盘事件和触摸模拟均需 CDP）
        try { this.wnd.webContents.debugger.attach('1.3') } catch { /* ignore */ }

        // 仅在user_agent非空时设置
        if (this._options.user_agent) {
            this.wnd.webContents.setUserAgent(this._options.user_agent)
        }

        const cookies = exchangeCookie2ElectronCookie(this._options.cookies)
        for (const entry of cookies) {
            await this.wnd.webContents.session.cookies.set(entry)
        }

        // 注册paint事件 - CPU渲染路径
        // 官方签名: (event, dirtyRect, image)
        // image为NativeImage，通过toBitmap()获取BGRA像素数据
        let nextFrameTime = 0
        const frameInterval = 1000 / this._options.max_frame_rate
        this.wnd.webContents.on('paint', (_event: any, dirtyRect: any, image: any) => {
            // 帧率节流：使用高精度计时器限制回调频率不超过目标帧率
            const now = performance.now()
            if (now < nextFrameTime) return
            // 计算下一帧时间（基于当前时间，防止帧堆积）
            nextFrameTime = now + frameInterval

            if (!this._paintCallback) return
            if (!image) return

            // 将NativeImage转为BGRA像素数据
            // toBitmap() 返回 Buffer，包含原始BGRA像素（无头部，从左上到右下逐行排列）
            const bitmap = image.toBitmap()
            if (!bitmap || bitmap.length === 0) {
                return
            }

            const size = image.getSize()
            // 记录实际内容尺寸（用于坐标转换）
            this._contentWidth = size.width
            this._contentHeight = size.height
            this._paintCallback({
                data: new Uint8Array(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
                width: size.width,
                height: size.height,
            })
        })

        // 监听窗口关闭
        this.wnd.on('closed', () => {
            this.wnd = null
            this._closed = true
        })

        // 加载初始URL
        try { await this.wnd.loadURL(this._options.initial_url) } catch { /* ignore */ }

        // 启动时根据配置决定是否启用触摸模拟
        if (this._options.touch_emulation) {
            this.setTouchEmulation(true)
        }
    }

    /// 停止Webview
    async stop(): Promise<void> {
        if (this.wnd && !this.wnd.isDestroyed()) {
            try { this.wnd.webContents.debugger.detach() } catch { /* ignore */ }
            this.wnd.close()
        }
        this.wnd = null
        this._closed = true
    }

    /// 执行JavaScript代码
    executeJavaScript(code: string): Promise<void> {
        if (!this.wnd || this.wnd.isDestroyed()) {
            throw new Error(`Webview ${this._sessionId} is not running`)
        }
        return this.wnd.webContents.executeJavaScript(code)
    }

    /// 导航到URL
    loadURL(url: string): Promise<void> {
        if (!this.wnd || this.wnd.isDestroyed()) {
            throw new Error(`Webview ${this._sessionId} is not running`)
        }
        return this.wnd.loadURL(url)
    }

    /// 设置Cookie
    async setCookies(cookies: CookieExchangeSet): Promise<void> {
        if (!this.wnd || this.wnd.isDestroyed()) {
            throw new Error(`Webview ${this._sessionId} is not running`)
        }
        const entries = exchangeCookie2ElectronCookie(cookies)
        for (const entry of entries) {
            await this.wnd.webContents.session.cookies.set(entry)
        }
    }

    /// 获取当前URL
    getURL(): string {
        if (!this.wnd || this.wnd.isDestroyed()) {
            return ''
        }
        return this.wnd.webContents.getURL()
    }

    /// 是否启用触摸模拟
    private _touchEmulation = false
    /// 当前活跃触摸点ID（0表示无活跃触摸）
    private _activeTouchId = 0
    /// 下一个触摸点ID
    private _nextTouchId = 1

    /// 设置触摸模拟（通过CDP Emulation API）
    setTouchEmulation(enabled: boolean): void {
        if (!this.wnd) return
        this._touchEmulation = enabled
        const wc = this.wnd.webContents
        if (enabled) {
            wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
                enabled: true,
                maxTouchPoints: 1,
            }).catch(() => { /* ignore */ })
            // 注入 touch-action CSS，阻止 Chromium 对无触摸监听器的页面
            // 做 touch→mouse 回退（否则 drag 会变成文本选择而非滚动）
            this.injectTouchCSS()
        } else {
            wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
                enabled: false,
            }).catch(() => { /* ignore */ })
            this._activeTouchId = 0
            this.removeTouchCSS()
        }
    }

    /// 注入 touch-action CSS 到页面，确保触摸手势被浏览器原生处理（滚动等）
    private injectTouchCSS(): void {
        if (!this.wnd) return
        this.wnd.webContents.executeJavaScript(`
            (function(){
                if(document.getElementById('__sw_touch_css')) return;
                var s = document.createElement('style');
                s.id = '__sw_touch_css';
                s.textContent = 'html{touch-action:manipulation}';
                document.head.appendChild(s);
            })()
        `).catch(() => { /* ignore */ })
    }

    /// 移除注入的触摸CSS
    private removeTouchCSS(): void {
        if (!this.wnd) return
        this.wnd.webContents.executeJavaScript(`
            var s = document.getElementById('__sw_touch_css');
            if(s) s.remove();
        `).catch(() => { /* ignore */ })
    }

    /// 统一输入事件分发入口
    /// 触摸模式下鼠标事件通过CDP Input.dispatchTouchEvent直接注入，
    /// 非触摸模式和其他事件类型仍走 sendInputEvent
    dispatchInputEvent(event: {
        type: number
        x: number
        y: number
        button?: number
        deltaX?: number
        deltaY?: number
        code?: string
        key?: string
        modifiers?: string[]
        text?: string
    }): void {
        if (!this.wnd || this.closed) return

        switch (event.type) {
            case 0: // MouseMove
            case 1: // MouseDown
            case 2: // MouseUp
                if (this._touchEmulation) {
                    this.dispatchCDPTouchEvent(event)
                } else {
                    this.dispatchMouseEvent(event)
                }
                break
            case 3: // MouseWheel
                this.dispatchMouseWheelEvent(event)
                break
            case 4: // KeyDown
            case 5: // KeyUp
                this.dispatchKeyEvent(event)
                break
            case 6: // CompositionEnd
                this.wnd.webContents.insertText(event.text ?? '')
                break
            case 7: // TouchStart (不再使用)
            case 8: // TouchMove
            case 9: // TouchEnd
                break
        }
    }

    /// CDP直接注入触摸事件（解决offscreen窗口下touchmove不触发的问题）
    private dispatchCDPTouchEvent(event: {
        type: number
        x: number
        y: number
    }): void {
        if (!this.wnd) return
        const wc = this.wnd.webContents
        const { x, y } = this.toWebviewCoords(event.x, event.y)

        try {
            switch (event.type) {
                case 1: { // MouseDown → touchStart
                    this._activeTouchId = this._nextTouchId++
                    wc.debugger.sendCommand('Input.dispatchTouchEvent', {
                        type: 'touchStart',
                        touchPoints: [{ x, y, id: this._activeTouchId }],
                    }).catch(() => {})
                    break
                }
                case 0: { // MouseMove → touchMove
                    if (this._activeTouchId === 0) return // 无活跃触摸
                    wc.debugger.sendCommand('Input.dispatchTouchEvent', {
                        type: 'touchMove',
                        touchPoints: [{ x, y, id: this._activeTouchId }],
                    }).catch(() => {})
                    break
                }
                case 2: { // MouseUp → touchEnd
                    if (this._activeTouchId === 0) break
                    wc.debugger.sendCommand('Input.dispatchTouchEvent', {
                        type: 'touchEnd',
                        touchPoints: [{ x, y, id: this._activeTouchId }],
                    }).catch(() => {})
                    this._activeTouchId = 0
                    break
                }
            }
        } catch {
            // CDP dispatch失败（debugger未连接等），忽略
        }
    }

    /// sendInputEvent 鼠标事件（非触摸模式）
    private dispatchMouseEvent(event: {
        type: number
        x: number
        y: number
        button?: number
    }): void {
        if (!this.wnd) return
        const btnMap: Record<number, 'left' | 'middle' | 'right'> = { 0: 'left', 1: 'middle', 2: 'right' }
        const { x, y } = this.toWebviewCoords(event.x, event.y)
        this.wnd.webContents.sendInputEvent({
            type: event.type === 0 ? 'mouseMove' : event.type === 1 ? 'mouseDown' : 'mouseUp',
            x, y,
            button: btnMap[event.button ?? 0] ?? 'left',
            clickCount: 1,
        })
    }

    /// sendInputEvent 滚轮事件
    private dispatchMouseWheelEvent(event: {
        x: number
        y: number
        deltaX?: number
        deltaY?: number
    }): void {
        if (!this.wnd) return
        const { x, y } = this.toWebviewCoords(event.x, event.y)
        this.wnd.webContents.sendInputEvent({
            type: 'mouseWheel', x, y,
            deltaX: -(event.deltaX ?? 0),
            deltaY: -(event.deltaY ?? 0),
        })
    }

    /// CDP Input.dispatchKeyEvent — 比 sendInputEvent 更可靠的键盘注入
    /// 支持方向键等非可打印键（通过 windowsVirtualKeyCode 精确映射）
    private dispatchKeyEvent(event: {
        type: number
        code?: string
        key?: string
        modifiers?: string[]
    }): void {
        if (!this.wnd) return
        const wc = this.wnd.webContents
        if (!wc.debugger.isAttached()) return
        const code = event.code ?? ''
        const key = event.key ?? ''
        const vk = codeToVK(code)
        const mods = modifiersToCDP(event.modifiers ?? [])

        if (event.type === 4) {
            // KeyDown: rawKeyDown → 浏览器识别按键按下，触发 keydown 事件
            // 可打印字符才设 unmodifiedText，非可打印键（Backspace/方向键）必须为空
            const printable = key.length === 1
            wc.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'rawKeyDown',
                key, code,
                windowsVirtualKeyCode: vk,
                unmodifiedText: printable ? key.toLowerCase() : '',
                modifiers: mods,
            }).catch(() => { /* ignore */ })

            // 可打印字符 → char 事件插入文字
            if (printable) {
                wc.debugger.sendCommand('Input.dispatchKeyEvent', {
                    type: 'char',
                    key, code,
                    text: key,
                    unmodifiedText: key.toLowerCase(),
                    windowsVirtualKeyCode: vk,
                    modifiers: mods,
                }).catch(() => { /* ignore */ })
            }
        } else {
            // KeyUp
            wc.debugger.sendCommand('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key, code,
                windowsVirtualKeyCode: vk,
                modifiers: mods,
            }).catch(() => { /* ignore */ })
        }
    }
}
