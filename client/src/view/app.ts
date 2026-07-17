/// View 应用主逻辑 - 全屏显示远程浏览器内容

import {
  ShadowWolfAPI,
  ShadowWolfWS,
  ShadowWolfRTC,
  VideoDecoderWrapper,
  createRenderer,
  InputManager,
  WsMessageType,
  type SessionInfo,
  type VideoRenderer,
  type IceServerConfig,
  type ServerOfferData,
  type WsMessage,
} from '@shadow-wolf/runtime'
import { PerformanceOverlay } from './overlay'
import { ControlBar, type ControlBarActions } from './controlbar'

/// 应用状态
type AppState = 'disconnected' | 'connecting' | 'connected' | 'error'

export class App {
  private sessionId: string
  private token: string

  private api: ShadowWolfAPI | null = null
  private ws: ShadowWolfWS | null = null
  private rtc: ShadowWolfRTC | null = null
  private decoder: VideoDecoderWrapper | null = null
  private renderer: VideoRenderer | null = null
  private inputManager: InputManager | null = null
  private overlay: PerformanceOverlay | null = null
  private controlBar: ControlBar | null = null
  private sessionInfo: SessionInfo | null = null
  private state: AppState = 'disconnected'
  private renderLoopId: number | null = null
  private statsIntervalId: number | null = null

  private appEl: HTMLElement
  private canvas: HTMLCanvasElement

  constructor(sessionId: string, token: string) {
    this.sessionId = sessionId
    this.token = token

    this.appEl = document.getElementById('app')!
    this.canvas = document.getElementById('viewport') as HTMLCanvasElement
  }

  /// 主连接流程
  async start(): Promise<void> {
    try {
      this.setState('connecting')
      this.showStatus('正在连接...')

      // 1. 获取Session信息
      this.api = new ShadowWolfAPI(window.location.origin)
      this.api.setToken(this.token)
      this.sessionInfo = await this.api.getSession(this.sessionId)

      // 2. 建立WebSocket连接
      await this.setupWs()

      // 3. 建立WebRTC连接
      await this.setupWebrtc()

      // 4. 设置渲染器
      this.setupRenderer()

      // 5. 设置输入管理
      this.setupInput()

      // 6. 创建控制栏
      this.setupControlBar()

      // 7. 启动渲染循环
      this.startRenderLoop()

      // 8. 启动统计监控
      this.startStatsMonitor()

      // 连接成功，移除状态提示
      this.hideStatus()
      this.setState('connected')
    } catch (err) {
      this.setState('error')
      this.showError(`连接失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /// 建立WebSocket连接
  private async setupWs(): Promise<void> {
    const wsUrl = ShadowWolfAPI.toWsUrl(window.location.origin)
    this.ws = new ShadowWolfWS(wsUrl, this.token)
    await this.ws.connect()

    // 监听WS消息
    this.ws.onMessage((msg) => {
      this.handleWsMessage(msg)
    })
  }

  /// 建立WebRTC连接
  private async setupWebrtc(): Promise<void> {
    if (!this.ws) throw new Error('WebSocket未初始化')

    this.rtc = new ShadowWolfRTC()

    // 发送SignalOffer
    this.ws.sendSignalOffer(this.sessionId)

    // 等待SignalAnswer（在handleWsMessage中处理）
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('WebRTC信令超时'))
      }, 30000)

      this._webrtcResolve = () => {
        clearTimeout(timeout)
        resolve()
      }
    })
  }

  private _webrtcResolve: (() => void) | null = null

  /// resize事件绑定（用于removeEventListener）
  private _onResize = () => this.sizeCanvas()

  /// 处理WS消息
  private handleWsMessage(msg: WsMessage): void {
    switch (msg.type) {
      case WsMessageType.SignalAnswer: {
        this.handleSignalAnswer(msg)
        break
      }
      case WsMessageType.SignalIceCandidate: {
        this.handleSignalIceCandidate(msg)
        break
      }
      case WsMessageType.CurrentUrl: {
        this.handleCurrentUrl(msg)
        break
      }
      case WsMessageType.Error: {
        console.error('服务器错误:', msg.data)
        this.showError(`服务器错误: ${msg.data}`)
        break
      }
    }
  }

  /// 处理SignalAnswer消息
  private async handleSignalAnswer(msg: WsMessage): Promise<void> {
    if (!this.rtc || !this.ws) return

    try {
      const data = msg.data as ServerOfferData
      // 获取ICE服务器配置（使用默认STUN）
      const iceServers = this.getIceServers()

      // 先注册track回调，再处理Offer
      // ontrack事件在setRemoteDescription期间同步触发，
      // 必须在handleServerOffer之前注册回调
      this.rtc.onTrack((track) => {
        this.handleVideoTrack(track)
      })

      // 处理服务器Offer
      const result = await this.rtc.handleServerOffer(
        data.sdp,
        data.iceCandidates,
        iceServers,
      )

      // 发送客户端Answer
      this.ws.sendClientAnswer(
        this.sessionId,
        result.answer.sdp ?? '',
        result.iceCandidates,
      )

      // WebRTC信令完成
      this._webrtcResolve?.()
    } catch (err) {
      console.error('处理SignalAnswer失败:', err)
      this.showError(`WebRTC连接失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /// 处理SignalIceCandidate消息
  private async handleSignalIceCandidate(msg: WsMessage): Promise<void> {
    if (!this.rtc) return
    try {
      await this.rtc.addIceCandidate(msg.data as RTCIceCandidateInit)
    } catch (err) {
      console.warn('添加ICE候选失败:', err)
    }
  }

  /// 处理服务器推送的当前URL
  private handleCurrentUrl(msg: WsMessage): void {
    const data = msg.data as { url?: string } | undefined
    if (data?.url) {
      this.controlBar?.setUrl(data.url)
    }
  }

  /// 处理视频轨道
  private async handleVideoTrack(track: MediaStreamTrack): Promise<void> {
    if (!this.sessionInfo) return

    try {
      // 创建视频解码器
      const codec = this.sessionInfo.user_agent?.includes('VP9') ? 'vp9' as const : 'avc' as const
      this.decoder = new VideoDecoderWrapper(codec)
      await this.decoder.initFromTrack(track)

      // 更新叠加层信息
      this.overlay?.setResolution(this.sessionInfo.width, this.sessionInfo.height)
      this.overlay?.setCodec(codec)
    } catch (err) {
      console.error('视频轨道初始化失败:', err)
    }
  }

  /// 设置渲染器
  private setupRenderer(): void {
    if (!this.sessionInfo) return

    this.renderer = createRenderer()
    this.renderer.init(
      this.canvas,
      this.sessionInfo.width,
      this.sessionInfo.height,
    )

    // 调整canvas CSS尺寸以匹配视口宽高比，避免letterbox和浏览器缩放
    this.sizeCanvas()
    window.addEventListener('resize', this._onResize)

    // 创建性能叠加层
    this.overlay = new PerformanceOverlay(this.appEl)
    this.overlay.setResolution(this.sessionInfo.width, this.sessionInfo.height)
  }

  /// 根据视口大小调整canvas CSS尺寸，维持服务端宽高比
  private sizeCanvas(): void {
    if (!this.sessionInfo) return
    const cw = this.appEl.clientWidth
    const ch = this.appEl.clientHeight
    const aspect = this.sessionInfo.width / this.sessionInfo.height
    let w: number, h: number
    if (cw / ch > aspect) {
      h = ch
      w = Math.round(h * aspect)
    } else {
      w = cw
      h = Math.round(w / aspect)
    }
    this.canvas.style.width = `${w}px`
    this.canvas.style.height = `${h}px`
    // 居中
    this.canvas.style.position = 'absolute'
    this.canvas.style.left = `${Math.round((cw - w) / 2)}px`
    this.canvas.style.top = `${Math.round((ch - h) / 2)}px`
  }

  /// 设置输入管理
  private setupInput(): void {
    if (!this.rtc || !this.sessionInfo) return

    this.inputManager = new InputManager(
      this.canvas,
      (event) => this.rtc!.sendInput(event),
      this.sessionInfo.width,
      this.sessionInfo.height,
      false, // 不自动检测移动设备，触摸模拟默认禁用
    )
    this.inputManager.attach()
  }

  /// 创建控制栏
  private setupControlBar(): void {
    if (!this.ws) return
    const ws = this.ws
    const sessionId = this.sessionId

    const actions: ControlBarActions = {
      onBack: () => ws.sendNavBack(sessionId),
      onForward: () => ws.sendNavForward(sessionId),
      onRefresh: () => ws.sendNavRefresh(sessionId),
      onNavigate: (url) => {
        ws.sendNavToUrl(sessionId, url)
        this.controlBar?.setUrl(url)
      },
      onToggleTouchSimulation: (enabled) => {
        this.inputManager?.setTouchSimulation(enabled)
        ws.sendToggleTouchEmulation(sessionId, enabled)
      },
    }

    this.controlBar = new ControlBar(this.appEl, actions)

    // 同步初始触摸模拟状态（自动检测）
    if (this.inputManager?.touchSimulation) {
      this.controlBar.setTouchSimulation(true)
    }

    // 显示初始URL
    if (this.sessionInfo?.initial_url) {
      this.controlBar.setUrl(this.sessionInfo.initial_url)
    }
  }

  /// 启动渲染循环
  private startRenderLoop(): void {
    const loop = () => {
      if (this.state === 'disconnected') return

      if (this.decoder) {
        if (this.decoder.currentFrame) {
          this.renderer?.renderFrame(this.decoder.currentFrame)
        } else if (this.decoder.videoElement) {
          this.renderer?.renderFrame(this.decoder.videoElement)
        }
      }

      this.overlay?.recordFrame()
      this.renderLoopId = requestAnimationFrame(loop)
    }
    this.renderLoopId = requestAnimationFrame(loop)
  }

  /// 启动统计监控（每2秒获取一次WebRTC stats）
  private startStatsMonitor(): void {
    this.statsIntervalId = window.setInterval(() => {
      this.measureLatency()
    }, 2000)
  }

  /// 测量延迟
  private async measureLatency(): Promise<void> {
    if (!this.rtc) return
    const pc = this.rtc.peerConnection
    if (!pc) return

    try {
      const stats = await pc.getStats()
      stats.forEach((report) => {
        const r = report as Record<string, unknown>
        if (
          r.type === 'candidate-pair' &&
          r.state === 'succeeded' &&
          typeof r.currentRoundTripTime === 'number'
        ) {
          const rtt = r.currentRoundTripTime * 1000 // 秒→毫秒
          this.overlay?.updateLatency(rtt)
        }
      })
    } catch {
      // 忽略stats获取错误
    }
  }

  /// 获取ICE服务器配置
  private getIceServers(): IceServerConfig[] {
    // 默认使用Google STUN服务器
    return [
      {
        urls: ['stun:stun.l.google.com:19302'],
      },
    ]
  }

  /// 断开连接
  disconnect(): void {
    this.setState('disconnected')

    window.removeEventListener('resize', this._onResize)

    if (this.renderLoopId !== null) {
      cancelAnimationFrame(this.renderLoopId)
      this.renderLoopId = null
    }

    if (this.statsIntervalId !== null) {
      clearInterval(this.statsIntervalId)
      this.statsIntervalId = null
    }

    this.inputManager?.detach()
    this.inputManager = null

    this.overlay?.dispose()
    this.overlay = null

    this.renderer?.dispose()
    this.renderer = null

    this.controlBar?.dispose()
    this.controlBar = null

    this.decoder?.close()
    this.decoder = null

    this.rtc?.close()
    this.rtc = null

    this.ws?.close()
    this.ws = null
  }

  /// 设置状态
  private setState(state: AppState): void {
    this.state = state
  }

  /// 显示加载状态
  private showStatus(text: string): void {
    this.removeStatus()
    const el = document.createElement('div')
    el.className = 'status-overlay'
    el.id = 'status-overlay'
    el.innerHTML = `
      <div class="spinner"></div>
      <div class="status-text">${text}</div>
    `
    this.appEl.appendChild(el)
  }

  /// 显示错误状态
  private showError(text: string): void {
    this.removeStatus()
    const el = document.createElement('div')
    el.className = 'status-overlay error'
    el.id = 'status-overlay'
    el.innerHTML = `
      <div class="error-icon">✕</div>
      <div class="status-text">${text}</div>
    `
    this.appEl.appendChild(el)
  }

  /// 隐藏状态
  private hideStatus(): void {
    this.removeStatus()
  }

  /// 移除状态元素
  private removeStatus(): void {
    const existing = document.getElementById('status-overlay')
    if (existing) existing.remove()
  }
}
