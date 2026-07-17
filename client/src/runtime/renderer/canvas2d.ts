/**
 * Canvas2D 视频渲染器
 * 最简单的渲染器实现，使用 Canvas 2D API 的 drawImage 渲染视频帧
 * 作为 WebGL 不可用时的最终回退方案
 */

import type { VideoRenderer } from './types.js'

/// Canvas2D 视频渲染器
export class Canvas2DRenderer implements VideoRenderer {
  readonly type = 'canvas2d'

  private ctx: CanvasRenderingContext2D | null = null
  private canvas: HTMLCanvasElement | null = null
  private width = 0
  private height = 0

  /// 初始化渲染器
  init(canvas: HTMLCanvasElement, width: number, height: number): void {
    this.canvas = canvas
    this.width = width
    this.height = height

    const ctx = canvas.getContext('2d', {
      alpha: false,
    })
    if (!ctx) {
      throw new Error('无法获取Canvas2D上下文')
    }
    this.ctx = ctx

    // 设置canvas大小
    canvas.width = width
    canvas.height = height

    // 关闭图像平滑以获得更清晰的像素效果（可选）
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'medium'
  }

  /// 渲染视频帧
  renderFrame(frame: VideoFrame | HTMLVideoElement): void {
    if (!this.ctx) return

    this.ctx.drawImage(frame, 0, 0, this.width, this.height)

    // 如果是VideoFrame，渲染后关闭以释放资源
    if (frame instanceof VideoFrame) {
      frame.close()
    }
  }

  /// 调整大小
  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    if (this.canvas) {
      this.canvas.width = width
      this.canvas.height = height
    }
  }

  /// 清理资源
  dispose(): void {
    this.ctx = null
    this.canvas = null
  }
}
