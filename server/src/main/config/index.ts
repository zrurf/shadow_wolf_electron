import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/// 视频编码器类型
export type VideoCodec = 'avc' | 'vp9'

/// JWT密钥配置 - 支持多种密钥格式
export interface JwtKeyConfig {
    /// HMAC共享密钥
    secret?: string
    /// RSA/ECDSA PEM公钥
    public_key?: string
    /// JWK公钥对象 (直接传入，支持RSA和EC)
    jwk?: Record<string, unknown>
    /// JWKS URL (从URL获取密钥集)
    jwks_url?: string
    /// JWT签发者 (iss校验)
    issuer?: string
    /// JWT受众 (aud校验)
    audience?: string
}

/// 编解码器配置
export interface CodecConfig {
    /// 视频编码器
    video_codec: VideoCodec
    /// 视频比特率 (bps)
    video_bitrate: number
    /// 视频关键帧间隔 (帧数)
    key_frame_interval: number
}

/// 服务器配置
export interface ServerConfig {
    /// HTTP服务器主机
    http_host: string
    /// HTTP服务器端口
    http_port: number
    /// WebSocket路径
    ws_path: string
    /// WebRTC配置
    webrtc: {
        /// ICE服务器列表
        ice_servers: Array<{ urls: string[]; username?: string; credential?: string }>
    }
    /// JWT鉴权配置
    jwt: JwtKeyConfig
    /// 管理员用户ID
    admin_user_id: string
    /// 编解码器配置
    codec: CodecConfig
    /// 最大帧率
    max_frame_rate: number
    /// 默认webview宽度
    default_width: number
    /// 默认webview高度
    default_height: number
    /// SQLite数据库路径
    db_path: string
}

export function loadConfig(): ServerConfig {
    const configPath = resolve(process.env.SHADOW_WOLF_CONFIG ?? './config.json')
    const raw = readFileSync(configPath, 'utf-8')
    const json = JSON.parse(raw) as Partial<ServerConfig>

    if (!json.admin_user_id) {
        throw new Error(`Missing required config field: admin_user_id`)
    }

    return {
        http_host: json.http_host ?? '0.0.0.0',
        http_port: json.http_port ?? 3000,
        ws_path: json.ws_path ?? '/ws',
        webrtc: {
            ice_servers: json.webrtc?.ice_servers ?? [{ urls: ['stun:stun.l.google.com:19302'] }],
        },
        jwt: json.jwt ?? {},
        admin_user_id: json.admin_user_id,
        codec: {
            video_codec: json.codec?.video_codec ?? 'avc',
            video_bitrate: json.codec?.video_bitrate ?? 8_000_000,
            key_frame_interval: json.codec?.key_frame_interval ?? 60,
        },
        max_frame_rate: json.max_frame_rate ?? 30,
        default_width: json.default_width ?? 1920,
        default_height: json.default_height ?? 1080,
        db_path: json.db_path ?? './shadow_wolf.db',
    }
}

let _config: ServerConfig | undefined

export const config: ServerConfig = new Proxy({} as ServerConfig, {
    get(_target, prop: keyof ServerConfig) {
        if (!_config) {
            _config = loadConfig()
        }
        return _config[prop]
    },
})
