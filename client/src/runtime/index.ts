/**
 * ShadowWolf Runtime 包入口
 * 导出所有公开的类型、类和工具函数
 */

// 类型定义
export type {
  SessionState,
  SessionInfo,
  CreateSessionOptions,
  UpdateSessionOptions,
  WsMessage,
  MouseInputEvent,
  WheelInputEvent,
  KeyInputEvent,
  InputEvent,
  VideoCodec,
  IceServerConfig,
  ServerOfferData,
  AuthResultData,
  JsResultData,
  ErrorData,
} from './types.js'

export {
  WsMessageType,
  InputEventType,
} from './types.js'

// API客户端
export { ShadowWolfAPI, ApiError } from './api.js'

// WebSocket客户端
export { ShadowWolfWS } from './ws.js'

// WebRTC客户端
export { ShadowWolfRTC } from './webrtc.js'
export type { IceGatherResult } from './webrtc.js'

// 视频解码器
export { VideoDecoderWrapper } from './decoder.js'
export type { FrameCallback } from './decoder.js'

// 渲染器
export { createRenderer } from './renderer/index.js'
export type { VideoRenderer } from './renderer/index.js'
export { WebGL2Renderer } from './renderer/webgl2.js'
export { WebGLRenderer } from './renderer/webgl.js'
export { Canvas2DRenderer } from './renderer/canvas2d.js'

// 输入管理器
export { InputManager } from './input.js'

// 移动设备适配
export {
  isMobileDevice,
  setupMobileViewport,
  preventDefaultTouchBehavior,
  getSafeAreaInsets,
} from './mobile.js'
