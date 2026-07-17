/**
 * 渲染器接口定义
 * 定义所有视频渲染器必须实现的接口
 */

/// 视频渲染器接口
export interface VideoRenderer {
  /// 初始化渲染器
  init(canvas: HTMLCanvasElement, width: number, height: number): void
  /// 渲染视频帧
  renderFrame(frame: VideoFrame | HTMLVideoElement): void
  /// 调整大小
  resize(width: number, height: number): void
  /// 清理资源
  dispose(): void
  /// 渲染器类型
  readonly type: string
}
