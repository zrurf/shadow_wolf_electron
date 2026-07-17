/**
 * WebSocket 客户端
 * 使用 CBOR 编解码与服务器进行实时通信
 */

import { Encoder, Decoder } from 'cbor-x'
import { WsMessageType } from './types.js'
import type { WsMessage } from './types.js'

/// CBOR编码器实例（与服务器配置一致）
const encoder = new Encoder({ useRecords: false })
/// CBOR解码器实例
const decoder = new Decoder({ useRecords: false })

/// ShadowWolf WebSocket 客户端
export class ShadowWolfWS {
  private ws: WebSocket | null = null
  private messageHandlers: Set<(message: WsMessage) => void> = new Set()
  private resolveConnect: (() => void) | null = null
  private rejectConnect: ((error: Error) => void) | null = null
  private _isAuthenticated = false

  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  /// 是否已连接
  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  /// 是否已认证
  get isAuthenticated(): boolean {
    return this._isAuthenticated
  }

  /// 连接WebSocket并发送Auth消息
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.isConnected) {
        resolve()
        return
      }

      this.resolveConnect = resolve
      this.rejectConnect = reject

      this.ws = new WebSocket(this.url)
      this.ws.binaryType = 'arraybuffer'

      this.ws.onopen = () => {
        // 连接成功后自动发送Auth消息（服务端期望data为token字符串）
        this.send({
          type: WsMessageType.Auth,
          data: this.token,
        })
      }

      this.ws.onmessage = (event: MessageEvent) => {
        try {
          const data = event.data instanceof ArrayBuffer
            ? event.data
            : new Uint8Array(event.data)
          const message = decoder.decode(new Uint8Array(data)) as WsMessage
          this.handleMessage(message)
        } catch (err) {
          console.error('[ShadowWolfWS] 解码消息失败:', err)
        }
      }

      this.ws.onerror = (event) => {
        const error = new Error('WebSocket连接错误')
        this.rejectConnect?.(error)
        this.cleanup()
      }

      this.ws.onclose = (event) => {
        this._isAuthenticated = false
        // 如果连接关闭且尚未resolve/reject，说明认证未完成（如4001关闭）
        if (this.rejectConnect) {
          this.rejectConnect(new Error(`连接已关闭: ${event.reason || event.code}`))
        }
        this.cleanup()
      }
    })
  }

  /// 处理收到的消息
  private handleMessage(message: WsMessage): void {
    // 处理认证结果
    if (message.type === WsMessageType.AuthResult) {
      const result = message.data as { success?: boolean; error?: string } | undefined
      if (result?.success) {
        this._isAuthenticated = true
        this.resolveConnect?.()
      } else {
        this._isAuthenticated = false
        const error = new Error(result?.error ?? '认证失败')
        this.rejectConnect?.(error)
      }
      this.resolveConnect = null
      this.rejectConnect = null
      return
    }

    // 分发消息给所有监听器
    for (const handler of this.messageHandlers) {
      try {
        handler(message)
      } catch (err) {
        console.error('[ShadowWolfWS] 消息处理器异常:', err)
      }
    }
  }

  /// CBOR编码发送消息
  send(message: WsMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      console.warn('[ShadowWolfWS] WebSocket未连接，无法发送消息')
      return
    }

    try {
      const encoded = encoder.encode(message)
      this.ws.send(new Uint8Array(encoded.buffer as ArrayBuffer, encoded.byteOffset, encoded.byteLength))
    } catch (err) {
      console.error('[ShadowWolfWS] 编码发送消息失败:', err)
    }
  }

  /// 注册消息监听，返回取消监听函数
  onMessage(handler: (message: WsMessage) => void): () => void {
    this.messageHandlers.add(handler)
    return () => {
      this.messageHandlers.delete(handler)
    }
  }

  /// 发送连接请求（请求服务器创建WebRTC Offer）
  sendSignalOffer(sessionId: string): void {
    this.send({
      type: WsMessageType.SignalOffer,
      sessionId,
      data: {},
    })
  }

  /// 发送客户端Answer SDP和ICE候选
  sendClientAnswer(
    sessionId: string,
    answerSdp: string,
    iceCandidates: RTCIceCandidateInit[],
  ): void {
    this.send({
      type: WsMessageType.SignalClientAnswer,
      sessionId,
      data: {
        sdp: answerSdp,
        type: 'answer',
        iceCandidates,
      },
    })
  }

  /// 发送ICE候选
  sendIceCandidate(sessionId: string, candidate: RTCIceCandidateInit): void {
    this.send({
      type: WsMessageType.SignalIceCandidate,
      sessionId,
      data: candidate,
    })
  }

  /// 发送Cookie设置请求
  sendSetCookie(sessionId: string, cookies: Record<string, string>): void {
    this.send({
      type: WsMessageType.SetCookie,
      sessionId,
      data: { cookies },
    })
  }

  /// 发送JS执行请求
  sendExecuteJs(sessionId: string, code: string, requestId: string): void {
    this.send({
      type: WsMessageType.ExecuteJs,
      sessionId,
      data: { code, requestId },
    })
  }

  /// 导航：后退
  sendNavBack(sessionId: string): void {
    this.send({ type: WsMessageType.NavBack, sessionId })
  }

  /// 导航：前进
  sendNavForward(sessionId: string): void {
    this.send({ type: WsMessageType.NavForward, sessionId })
  }

  /// 导航：刷新
  sendNavRefresh(sessionId: string): void {
    this.send({ type: WsMessageType.NavRefresh, sessionId })
  }

  /// 导航：跳转URL
  sendNavToUrl(sessionId: string, url: string): void {
    this.send({ type: WsMessageType.NavToUrl, sessionId, data: { url } })
  }

  /// 切换触摸模拟（服务端CDP Emulation API控制）
  sendToggleTouchEmulation(sessionId: string, enabled: boolean): void {
    this.send({ type: WsMessageType.ToggleTouchEmulation, sessionId, data: { enabled } })
  }

  /// 清理连接状态
  private cleanup(): void {
    this.resolveConnect = null
    this.rejectConnect = null
  }

  /// 关闭WebSocket连接
  close(): void {
    if (this.ws) {
      this.ws.onopen = null
      this.ws.onmessage = null
      this.ws.onerror = null
      this.ws.onclose = null
      this.ws.close()
      this.ws = null
    }
    this._isAuthenticated = false
    this.messageHandlers.clear()
    this.cleanup()
  }
}
