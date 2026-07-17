import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { config } from '../config/index.js'

/// Session状态
export type SessionState = 'creating' | 'recovering' | 'running' | 'stopped' | 'error'

/// Session信息 (数据库存储)
export interface SessionInfo {
  /// Session唯一ID
  id: string
  /// 所属用户ID
  user_id: string
  /// Session名称
  name: string
  /// Session状态
  state: SessionState
  /// 初始URL
  initial_url: string
  /// Webview宽度
  width: number
  /// Webview高度
  height: number
  /// 最大帧率
  max_frame_rate: number
  /// User Agent
  user_agent: string
  /// 创建时间 (ISO字符串)
  created_at: string
  /// 更新时间 (ISO字符串)
  updated_at: string
}

/// CreateSessionOptions
export interface CreateSessionOptions {
  name?: string
  initial_url?: string
  width?: number
  height?: number
  max_frame_rate?: number
  user_agent?: string
}

let db: Database.Database

// 预编译语句
let stmtInsert: Database.Statement
let stmtGetById: Database.Statement
let stmtListByUser: Database.Statement
let stmtListAll: Database.Statement
let stmtDelete: Database.Statement

/// 初始化Session存储
export function initSessionStore(): void {
  db = new Database(config.db_path)

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'creating',
      initial_url TEXT NOT NULL DEFAULT '',
      width INTEGER NOT NULL DEFAULT 1920,
      height INTEGER NOT NULL DEFAULT 1080,
      max_frame_rate INTEGER NOT NULL DEFAULT 30,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)

  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id)`)

  stmtInsert = db.prepare(`
    INSERT INTO sessions (id, user_id, name, state, initial_url, width, height, max_frame_rate, user_agent, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  stmtGetById = db.prepare(`SELECT * FROM sessions WHERE id = ?`)
  stmtListByUser = db.prepare(`SELECT * FROM sessions WHERE user_id = ?`)
  stmtListAll = db.prepare(`SELECT * FROM sessions`)
  stmtDelete = db.prepare(`DELETE FROM sessions WHERE id = ?`)
}

function isAdmin(userId: string): boolean {
  return userId === config.admin_user_id
}

function rowToSessionInfo(row: Record<string, unknown>): SessionInfo {
  return {
    id: row.id as string,
    user_id: row.user_id as string,
    name: row.name as string,
    state: row.state as SessionState,
    initial_url: row.initial_url as string,
    width: row.width as number,
    height: row.height as number,
    max_frame_rate: row.max_frame_rate as number,
    user_agent: row.user_agent as string,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }
}

/// 创建新session
export function createSession(userId: string, opts: CreateSessionOptions): SessionInfo {
  const id = randomUUID()
  const now = new Date().toISOString()
  const name = opts.name ?? ''
  const state: SessionState = 'creating'
  const initial_url = opts.initial_url ?? ''
  const width = opts.width ?? 1920
  const height = opts.height ?? 1080
  const max_frame_rate = opts.max_frame_rate ?? 30
  const user_agent = opts.user_agent ?? ''

  stmtInsert.run(id, userId, name, state, initial_url, width, height, max_frame_rate, user_agent, now, now)

  return {
    id,
    user_id: userId,
    name,
    state,
    initial_url,
    width,
    height,
    max_frame_rate,
    user_agent,
    created_at: now,
    updated_at: now,
  }
}

/// 获取session (仅返回属于该用户的，admin可查看所有)
export function getSession(userId: string, sessionId: string): SessionInfo | null {
  const row = stmtGetById.get(sessionId) as Record<string, unknown> | undefined
  if (!row) return null
  if (!isAdmin(userId) && row.user_id !== userId) return null
  return rowToSessionInfo(row)
}

/// 列出用户的所有session (admin可查看所有)
export function listSessions(userId: string): SessionInfo[] {
  const rows = (isAdmin(userId) ? stmtListAll.all() : stmtListByUser.all(userId)) as Record<string, unknown>[]
  return rows.map(rowToSessionInfo)
}

/// 列出所有运行中或恢复中的session（用于服务器重启后恢复）
export function listRunningSessions(): SessionInfo[] {
  const stmt = db.prepare(`SELECT * FROM sessions WHERE state IN ('running', 'recovering')`)
  const rows = stmt.all() as Record<string, unknown>[]
  return rows.map(rowToSessionInfo)
}

/// 更新session信息
export function updateSession(
  userId: string,
  sessionId: string,
  updates: Partial<Pick<SessionInfo, 'name' | 'state' | 'width' | 'height' | 'max_frame_rate' | 'initial_url' | 'user_agent'>>
): SessionInfo | null {
  const existing = stmtGetById.get(sessionId) as Record<string, unknown> | undefined
  if (!existing) return null
  if (!isAdmin(userId) && existing.user_id !== userId) return null

  const now = new Date().toISOString()
  const setClauses: string[] = []
  const values: unknown[] = []

  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      setClauses.push(`${key} = ?`)
      values.push(value)
    }
  }

  if (setClauses.length === 0) {
    return rowToSessionInfo(existing)
  }

  setClauses.push('updated_at = ?')
  values.push(now)
  values.push(sessionId)

  const sql = `UPDATE sessions SET ${setClauses.join(', ')} WHERE id = ?`
  db.prepare(sql).run(...values)

  const updated = stmtGetById.get(sessionId) as Record<string, unknown> | undefined
  return updated ? rowToSessionInfo(updated) : null
}

/// 删除session (仅所有者或admin)
export function deleteSession(userId: string, sessionId: string): boolean {
  const existing = stmtGetById.get(sessionId) as Record<string, unknown> | undefined
  if (!existing) return false
  if (!isAdmin(userId) && existing.user_id !== userId) return false

  const result = stmtDelete.run(sessionId)
  return result.changes > 0
}
