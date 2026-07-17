/**
 * HTTP REST API 客户端
 * 提供与服务端 REST API 交互的所有方法
 */

import type {
  SessionInfo,
  CreateSessionOptions,
  UpdateSessionOptions,
} from './types.js'

/// API错误类
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: unknown,
  ) {
    super(`API Error ${status}: ${statusText}`)
    this.name = 'ApiError'
  }
}

/// ShadowWolf REST API 客户端
export class ShadowWolfAPI {
  private token: string | null = null

  constructor(private readonly baseUrl: string) {
    // 确保baseUrl使用HTTP协议（用户可能输入ws://或直接输入主机名）
    this.baseUrl = this.normalizeHttpUrl(baseUrl)
  }

  /// 将用户输入的URL规范化为HTTP URL
  private normalizeHttpUrl(url: string): string {
    if (url.startsWith('wss://')) {
      return url.replace('wss://', 'https://')
    }
    if (url.startsWith('ws://')) {
      return url.replace('ws://', 'http://')
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return `http://${url}`
    }
    return url
  }

  /// 从HTTP URL推导WebSocket URL
  static toWsUrl(httpUrl: string): string {
    if (httpUrl.startsWith('https://')) {
      return httpUrl.replace('https://', 'wss://') + '/ws'
    }
    if (httpUrl.startsWith('http://')) {
      return httpUrl.replace('http://', 'ws://') + '/ws'
    }
    return `ws://${httpUrl}/ws`
  }

  /// 设置认证Token
  setToken(token: string): void {
    this.token = token
  }

  /// 通用请求方法，自动附加 Authorization header
  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`
    const headers = new Headers(options.headers)

    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`)
    }

    // 如果有body且未设置Content-Type，默认设置为JSON
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    const response = await fetch(url, {
      ...options,
      headers,
    })

    if (!response.ok) {
      let body: unknown
      try {
        body = await response.json()
      } catch {
        body = await response.text()
      }
      throw new ApiError(response.status, response.statusText, body)
    }

    // 204 No Content 无响应体
    if (response.status === 204) {
      return undefined as T
    }

    return response.json() as Promise<T>
  }

  /// 健康检查
  health(): Promise<{ status: string }> {
    return this.request<{ status: string }>('/health')
  }

  /// 校验JWT Token
  verifyToken(token: string): Promise<{ valid: boolean; user_id?: string; is_admin?: boolean; error?: string }> {
    return this.request<{ valid: boolean; user_id?: string; is_admin?: boolean; error?: string }>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
  }

  /// 获取所有Session列表
  listSessions(): Promise<SessionInfo[]> {
    return this.request<SessionInfo[]>('/api/sessions')
  }

  /// 创建新Session
  createSession(opts: CreateSessionOptions): Promise<SessionInfo> {
    return this.request<SessionInfo>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(opts),
    })
  }

  /// 获取指定Session信息
  getSession(sessionId: string): Promise<SessionInfo> {
    return this.request<SessionInfo>(`/api/sessions/${sessionId}`)
  }

  /// 更新指定Session
  updateSession(sessionId: string, updates: UpdateSessionOptions): Promise<SessionInfo> {
    return this.request<SessionInfo>(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    })
  }

  /// 删除指定Session
  deleteSession(sessionId: string): Promise<void> {
    return this.request<void>(`/api/sessions/${sessionId}`, {
      method: 'DELETE',
    })
  }
}
