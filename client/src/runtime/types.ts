/**
 * 共享类型定义
 * 与服务端完全对齐的类型系统，确保前后端数据格式一致
 */

/// Session状态
export type SessionState = 'creating' | 'recovering' | 'running' | 'stopped' | 'error'

/// Session信息
export interface SessionInfo {
  id: string
  user_id: string
  name: string
  state: SessionState
  initial_url: string
  width: number
  height: number
  max_frame_rate: number
  user_agent: string
  created_at: string
  updated_at: string
}

/// 创建Session选项
export interface CreateSessionOptions {
  name?: string
  initial_url?: string
  width?: number
  height?: number
  max_frame_rate?: number
  user_agent?: string
}

/// 更新Session选项
export interface UpdateSessionOptions {
  name?: string
  initial_url?: string
  width?: number
  height?: number
  max_frame_rate?: number
  user_agent?: string
}

/// WebSocket消息类型 (与服务端对齐)
export enum WsMessageType {
  Auth = 0,
  AuthResult = 1,
  SetCookie = 2,
  ExecuteJs = 3,
  JsResult = 4,
  SignalOffer = 5,
  SignalAnswer = 6,
  SignalIceCandidate = 7,
  Error = 8,
  /// 客户端发送Answer SDP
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
  data?: unknown
}

/// 输入事件类型 (与服务端对齐)
export enum InputEventType {
  MouseMove = 0,
  MouseDown = 1,
  MouseUp = 2,
  MouseWheel = 3,
  KeyDown = 4,
  KeyUp = 5,
  /// IME组合输入完成
  CompositionEnd = 6,
  TouchStart = 7,
  TouchMove = 8,
  TouchEnd = 9,
}

/// 鼠标事件
export interface MouseInputEvent {
  type: InputEventType.MouseMove | InputEventType.MouseDown | InputEventType.MouseUp
  x: number
  y: number
  button: number
}

/// 滚轮事件
export interface WheelInputEvent {
  type: InputEventType.MouseWheel
  deltaX: number
  deltaY: number
  x: number
  y: number
}

/// 键盘事件
export interface KeyInputEvent {
  type: InputEventType.KeyDown | InputEventType.KeyUp
  code: string    // 物理按键 (e.code)，用于 keyDown/keyUp
  key: string     // 逻辑字符 (e.key)，用于 char 事件
  modifiers: string[]
}

/// IME组合输入完成事件
export interface CompositionEvent {
  type: InputEventType.CompositionEnd
  text: string
}

/// 触摸事件
export interface TouchInputEvent {
  type: InputEventType.TouchStart | InputEventType.TouchMove | InputEventType.TouchEnd
  touchPoints: Array<{ id: number; x: number; y: number; pressure?: number }>
}

/// 输入事件联合类型
export type InputEvent = MouseInputEvent | WheelInputEvent | KeyInputEvent | CompositionEvent | TouchInputEvent

/// 视频编码器类型
export type VideoCodec = 'avc' | 'vp9'

/// ICE服务器配置
export interface IceServerConfig {
  urls: string[]
  username?: string
  credential?: string
}

/// 服务端发送的Offer数据格式
export interface ServerOfferData {
  sdp: string
  type: string
  iceCandidates: RTCIceCandidateInit[]
}

/// 认证结果数据
export interface AuthResultData {
  success: boolean
  error?: string
}

/// JS执行结果数据
export interface JsResultData {
  requestId: string
  result?: unknown
  error?: string
}

/// 错误消息数据
export interface ErrorData {
  code: number
  message: string
}
