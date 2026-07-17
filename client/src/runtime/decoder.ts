/**
 * WebCodecs 视频解码器封装
 * 提供两种模式：
 * 1. WebRTC模式（默认）：使用 MediaStreamTrackProcessor 从 MediaStreamTrack 提取 VideoFrame
 * 2. 原始解码模式：直接用 VideoDecoder 解码原始编码数据（备用）
 */

import type { VideoCodec } from './types.js'

/// MediaStreamTrackProcessor 类型声明（WebCodecs API 的一部分，部分浏览器类型定义尚未包含）
declare class MediaStreamTrackProcessor {
  constructor(options: { track: MediaStreamTrack })
  readonly readable: ReadableStream<VideoFrame>
}

/// VideoFrame回调类型
export type FrameCallback = (frame: VideoFrame) => void

/// ShadowWolf 视频解码器封装
export class VideoDecoderWrapper {
  private decoder: VideoDecoder | null = null
  private trackProcessor: MediaStreamTrackProcessor | null = null
  private frameReader: ReadableStreamDefaultReader<VideoFrame> | null = null
  private _videoElement: HTMLVideoElement | null = null
  private latestFrame: VideoFrame | null = null
  private frameCallbacks: Set<FrameCallback> = new Set()
  private readLoopActive = false
  private codec: VideoCodec
  private _mode: 'trackProcessor' | 'videoDecoder' | 'videoElement' = 'trackProcessor'

  constructor(codec: VideoCodec = 'avc') {
    this.codec = codec
  }

  /// 当前使用的解码模式
  get mode(): string {
    return this._mode
  }

  /// 获取video元素（回退方案时使用）
  get videoElement(): HTMLVideoElement | null {
    return this._videoElement
  }

  /// 获取最新帧（用于渲染循环）
  get currentFrame(): VideoFrame | null {
    return this.latestFrame
  }

  /// 获取最新帧的快捷方法
  requestFrame(): VideoFrame | null {
    return this.latestFrame
  }

  /// 初始化原始VideoDecoder（备用模式）
  async init(): Promise<void> {
    // 检查WebCodecs支持
    if (typeof VideoDecoder === 'undefined') {
      throw new Error('当前浏览器不支持WebCodecs API')
    }

    const codecString = this.codec === 'avc' ? 'avc1.42001e' : 'vp09.00.10.08'

    // 检查编码器支持
    const support = await VideoDecoder.isConfigSupported({
      codec: codecString,
      optimizeForLatency: true,
    })
    if (!support.supported) {
      throw new Error(`不支持的视频编码: ${codecString}`)
    }

    this.decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        // 释放旧帧
        if (this.latestFrame) {
          this.latestFrame.close()
        }
        this.latestFrame = frame

        // 通知回调
        for (const callback of this.frameCallbacks) {
          try {
            callback(frame)
          } catch (err) {
            console.error('[VideoDecoderWrapper] 帧回调异常:', err)
          }
        }
      },
      error: (error: Error) => {
        console.error('[VideoDecoderWrapper] 解码错误:', error)
      },
    })

    this.decoder.configure({
      codec: codecString,
      optimizeForLatency: true,
    })

    this._mode = 'videoDecoder'
  }

  /// 从WebRTC轨道初始化（推荐模式）
  async initFromTrack(track: MediaStreamTrack): Promise<void> {
    console.log('[VideoDecoderWrapper] initFromTrack, track.readyState=' + track.readyState)
    // 优先尝试 MediaStreamTrackProcessor
    if (typeof MediaStreamTrackProcessor !== 'undefined') {
      try {
        this.trackProcessor = new MediaStreamTrackProcessor({ track })
        this.frameReader = this.trackProcessor.readable.getReader()
        this._mode = 'trackProcessor'
        console.log('[VideoDecoderWrapper] 使用MediaStreamTrackProcessor模式')
        this.startReadLoop()
        return
      } catch (err) {
        console.warn('[VideoDecoderWrapper] MediaStreamTrackProcessor初始化失败，回退到video元素方案:', err)
      }
    }

    // 回退到video元素方案
    console.log('[VideoDecoderWrapper] 使用video元素模式')
    this._videoElement = document.createElement('video')
    this._videoElement.autoplay = true
    this._videoElement.playsInline = true
    this._videoElement.muted = true
    this._videoElement.srcObject = new MediaStream([track])
    this._mode = 'videoElement'

    try {
      await this._videoElement.play()
      console.log('[VideoDecoderWrapper] video元素播放成功')
    } catch (err) {
      console.error('[VideoDecoderWrapper] video元素播放失败:', err)
    }
  }

  /// 启动帧读取循环
  private async startReadLoop(): Promise<void> {
    if (this.readLoopActive || !this.frameReader) return
    this.readLoopActive = true

    try {
      while (this.readLoopActive) {
        const result = await this.frameReader.read()
        if (result.done) {
          this.readLoopActive = false
          break
        }

        const frame = result.value

        // 释放旧帧
        if (this.latestFrame && this.latestFrame !== frame) {
          this.latestFrame.close()
        }
        this.latestFrame = frame

        // 通知回调
        for (const callback of this.frameCallbacks) {
          try {
            callback(frame)
          } catch (err) {
            console.error('[VideoDecoderWrapper] 帧回调异常:', err)
          }
        }
      }
    } catch (err) {
      if (this.readLoopActive) {
        console.error('[VideoDecoderWrapper] 帧读取循环异常:', err)
      }
    } finally {
      this.readLoopActive = false
    }
  }

  /// 注册帧回调
  onFrame(callback: FrameCallback): () => void {
    this.frameCallbacks.add(callback)
    return () => {
      this.frameCallbacks.delete(callback)
    }
  }

  /// 解码编码块（原始解码模式）
  decode(chunk: EncodedVideoChunk): void {
    if (!this.decoder) {
      throw new Error('解码器未初始化，请先调用init()')
    }
    if (this.decoder.state === 'closed') {
      console.warn('[VideoDecoderWrapper] 解码器已关闭')
      return
    }
    this.decoder.decode(chunk)
  }

  /// 关闭解码器并释放资源
  close(): void {
    this.readLoopActive = false

    // 释放帧读取器
    if (this.frameReader) {
      this.frameReader.cancel().catch(() => {})
      this.frameReader = null
    }

    this.trackProcessor = null

    // 关闭原始解码器
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close()
      this.decoder = null
    }

    // 释放最新帧
    if (this.latestFrame) {
      this.latestFrame.close()
      this.latestFrame = null
    }

    // 清理video元素
    if (this._videoElement) {
      this._videoElement.srcObject = null
      this._videoElement.remove()
      this._videoElement = null
    }

    this.frameCallbacks.clear()
  }
}
