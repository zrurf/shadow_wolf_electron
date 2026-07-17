/// 视频编码管线
/// 使用Electron OSR CPU渲染路径（offscreen: true, frame:false, useContentSize:true）
/// paint事件提供BGRA位图数据，通过swscale转换为yuv420p，再用libx264编码为H.264

import {
  Encoder,
  Frame,
  Rational,
  SoftwareScaleContext,
  FFmpegError,
  FF_ENCODER_LIBX264,
  AV_PIX_FMT_BGR0,
  AV_PIX_FMT_YUV420P,
  SWS_BILINEAR,
} from 'node-av'
import type { Packet } from 'node-av'
import { config } from '../config/index.js'

export interface EncodedVideoPacket {
  data: Uint8Array
  isKeyFrame: boolean
  timestamp: number
}

export class EncoderPipeline {
  private encoder: Encoder | null = null
  private scaler: SoftwareScaleContext | null = null
  private yuvFrame: Frame | null = null
  private onPacketCallback: ((packet: EncodedVideoPacket) => void) | null = null
  private frameCount = 0
  private frameDurationUs: number
  private _started = false
  /// 编码锁：true时编码循环正在运行，新帧只更新pendingFrame
  private encoding = false
  /// 待编码的最新帧（帧丢弃策略）
  private pendingFrame: { data: Uint8Array; width: number; height: number } | null = null
  private scalerWidth = 0
  private scalerHeight = 0

  constructor() {
    this.frameDurationUs = 1_000_000 / config.max_frame_rate
  }

  get started(): boolean {
    return this._started
  }

  onPacket(callback: (packet: EncodedVideoPacket) => void): void {
    this.onPacketCallback = callback
  }

  async start(width: number, height: number): Promise<void> {
    if (this._started) return

    this.encoder = await Encoder.create(FF_ENCODER_LIBX264, {
      context: {
        bitRate: config.codec.video_bitrate,
        gopSize: config.codec.key_frame_interval,
        timeBase: new Rational(1, config.max_frame_rate),
      },
      options: {
        preset: 'superfast',
        tune: 'zerolatency',
        profile: 'high',
      },
    })

    this._started = true
  }

  /// 确保swscale转换器已初始化（BGR0 → yuv420p，偶数列/行对齐）
  private ensureScaler(width: number, height: number): void {
    // yuv420p 要求宽高为偶数，向下取偶对齐
    const encW = width & ~1
    const encH = height & ~1

    if (this.scaler && this.scalerWidth === encW && this.scalerHeight === encH) {
      return
    }

    if (this.scaler) {
      try { this.scaler.freeContext() } catch { /* ignore */ }
    }

    const sws = new SoftwareScaleContext()
    sws.getContext(width, height, AV_PIX_FMT_BGR0, encW, encH, AV_PIX_FMT_YUV420P, SWS_BILINEAR)
    FFmpegError.throwIfError(sws.initContext(), 'Failed to configure BGR0→yuv420p converter')
    this.scaler = sws
    this.scalerWidth = encW
    this.scalerHeight = encH

    if (this.yuvFrame) {
      try { this.yuvFrame.free() } catch { /* ignore */ }
    }
    this.yuvFrame = new Frame()
    this.yuvFrame.alloc()
  }

  processBitmap(data: Uint8Array, width: number, height: number): void {
    if (!this._started || !this.encoder) {
      return
    }

    // 帧丢弃策略：始终保留最新帧，跳过积压的中间帧
    // 避免编码队列堆积导致2s+延迟
    this.pendingFrame = { data, width, height }
    if (this.encoding) return

    // 启动编码循环
    this.encodeLoop()
  }

  /// 编码循环：从pendingFrame取最新帧编码，编码期间输入事件可自由处理
  private async encodeLoop(): Promise<void> {
    this.encoding = true
    try {
      while (this.pendingFrame) {
        const frame = this.pendingFrame
        this.pendingFrame = null

        try {
          await this.encodeOne(frame.data, frame.width, frame.height)
        } catch (err) {
          console.error('编码帧失败:', err)
        }
      }
    } finally {
      this.encoding = false
    }
  }

  /// 编码单帧
  private async encodeOne(data: Uint8Array, width: number, height: number): Promise<void> {
    this.ensureScaler(width, height)

    const srcFrame = Frame.fromVideoBuffer(data as any, {
      width,
      height,
      format: AV_PIX_FMT_BGR0,
      timeBase: new Rational(1, config.max_frame_rate),
      pts: BigInt(this.frameCount),
    })

    const encW = width & ~1
    const encH = height & ~1

    try {
      const dst = this.yuvFrame!
      dst.unref()
      dst.format = AV_PIX_FMT_YUV420P
      dst.width = encW
      dst.height = encH
      const ret = await this.scaler!.scaleFrame(dst, srcFrame)
      FFmpegError.throwIfError(ret, 'Failed to convert BGR0→yuv420p')
      dst.timeBase = new Rational(1, config.max_frame_rate)
      dst.pts = BigInt(this.frameCount)
    } finally {
      srcFrame.free()
    }

    this.frameCount++

    const packets = await this.encoder!.encodeAll(this.yuvFrame!)
    for (const packet of packets) {
      this.handleEncodedPacket(packet)
      packet.free()
    }
  }

  private handleEncodedPacket(packet: Packet): void {
    if (!this.onPacketCallback) return

    const data = packet.data
    if (!data || data.length === 0) return

    const isKeyFrame = packet.hasFlags(1 as any)
    const timestamp = Number(packet.pts) * this.frameDurationUs

    this.onPacketCallback({
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      isKeyFrame,
      timestamp,
    })
  }

  async stop(): Promise<void> {
    if (!this._started) return
    this._started = false

    // 清空待编码帧
    this.pendingFrame = null

    if (this.encoder) {
      try { this.encoder.close() } catch { /* ignore */ }
    }
    this.encoder = null

    if (this.scaler) {
      try { this.scaler.freeContext() } catch { /* ignore */ }
    }
    this.scaler = null

    if (this.yuvFrame) {
      try { this.yuvFrame.free() } catch { /* ignore */ }
    }
    this.yuvFrame = null
  }
}
