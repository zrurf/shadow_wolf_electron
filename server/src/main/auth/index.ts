import jwt from 'jsonwebtoken'
import { createPublicKey } from 'node:crypto'
import { config } from '../config/index.js'

interface JwkKey {
  kid?: string
  kty: string
  n?: string
  e?: string
  crv?: string
  x?: string
  y?: string
  x5c?: string[]
  [key: string]: unknown
}

interface JwksResponse {
  keys: JwkKey[]
}

interface StoredJwkKey {
  kid?: string
  pem: string
}

let verificationSecret: string | Buffer | undefined
let storedJwkKeys: StoredJwkKey[] = []
let verifyOptions: jwt.VerifyOptions = {}

/// 将JWK对象转换为PEM公钥（支持RSA和EC）
function jwkToPem(key: JwkKey): string {
  if (key.x5c && key.x5c.length > 0) {
    return `-----BEGIN CERTIFICATE-----\n${key.x5c[0]}\n-----END CERTIFICATE-----`
  }

  const jwkInput: Record<string, unknown> = { kty: key.kty }
  if (key.kty === 'RSA') {
    jwkInput.n = key.n
    jwkInput.e = key.e
  } else if (key.kty === 'EC') {
    jwkInput.crv = key.crv
    jwkInput.x = key.x
    jwkInput.y = key.y
  } else {
    throw new Error(`不支持的JWK密钥类型: ${key.kty}`)
  }

  const publicKey = createPublicKey({ key: jwkInput, format: 'jwk' })
  return publicKey.export({ type: 'spki', format: 'pem' }).toString()
}

export async function initAuth(): Promise<void> {
  const jwtConfig = config.jwt

  verifyOptions = {}
  if (jwtConfig.issuer) {
    verifyOptions.issuer = jwtConfig.issuer
  }
  if (jwtConfig.audience) {
    verifyOptions.audience = jwtConfig.audience
  }

  if (jwtConfig.secret) {
    verificationSecret = jwtConfig.secret
    verifyOptions.algorithms = ['HS256', 'HS384', 'HS512'] as jwt.Algorithm[]
  } else if (jwtConfig.public_key) {
    verificationSecret = jwtConfig.public_key
    verifyOptions.algorithms = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'ES512'] as jwt.Algorithm[]
  } else if (jwtConfig.jwk) {
    const pem = jwkToPem(jwtConfig.jwk as JwkKey)
    storedJwkKeys = [{ kid: (jwtConfig.jwk as JwkKey).kid, pem }]
    const alg = (jwtConfig.jwk as JwkKey).alg as string | undefined
    verifyOptions.algorithms = (alg ? [alg] : ['ES256', 'ES384', 'ES512', 'RS256', 'RS384', 'RS512']) as jwt.Algorithm[]
    console.log(`[Auth] JWK已加载, kid=${(jwtConfig.jwk as JwkKey).kid}, alg=${alg ?? 'auto'}`)
  } else if (jwtConfig.jwks_url) {
    const response = await fetch(jwtConfig.jwks_url)
    if (!response.ok) {
      throw new Error(`Failed to fetch JWKS from ${jwtConfig.jwks_url}: ${response.status}`)
    }
    const jwks: JwksResponse = await response.json()
    storedJwkKeys = jwks.keys
      .filter((key) => key.kty === 'RSA' || key.kty === 'EC')
      .map((key) => ({
        kid: key.kid,
        pem: jwkToPem(key)
      }))
    if (storedJwkKeys.length === 0) {
      throw new Error('No supported keys found in JWKS response (requires RSA or EC)')
    }
    verifyOptions.algorithms = ['ES256', 'ES384', 'ES512', 'RS256', 'RS384', 'RS512'] as jwt.Algorithm[]
    console.log(`[Auth] JWKS已加载, ${storedJwkKeys.length} 个密钥`)
  }
}

export async function verifyToken(token: string): Promise<jwt.JwtPayload | null> {
  try {
    let secretOrKey: string | Buffer | undefined = verificationSecret

    if (!secretOrKey && storedJwkKeys.length > 0) {
      const decodedHeader = jwt.decode(token, { complete: true })
      if (!decodedHeader || typeof decodedHeader === 'string') {
        return null
      }
      const kid = decodedHeader.header.kid
      const matchedKey = storedJwkKeys.find((k) => k.kid === kid) || storedJwkKeys[0]
      secretOrKey = matchedKey.pem
    }

    if (!secretOrKey) {
      return null
    }

    const decoded = jwt.verify(token, secretOrKey, verifyOptions)
    if (typeof decoded === 'string') {
      return null
    }
    return decoded as jwt.JwtPayload
  } catch (err) {
    console.error('[Auth] Token验证失败:', (err as Error).message)
    return null
  }
}

export function getUserId(payload: jwt.JwtPayload): string | null {
  if (payload.sub) return payload.sub
  if (payload.user_id) return payload.user_id as string
  if (payload.uid) return payload.uid as string
  return null
}

export function isAdmin(payload: jwt.JwtPayload): boolean {
  const userId = getUserId(payload)
  return userId !== null && userId === config.admin_user_id
}

export function extractBearerToken(authorization: string | undefined): string | null {
  if (!authorization) return null
  const parts = authorization.split(' ')
  if (parts.length !== 2 || parts[0] !== 'Bearer') return null
  return parts[1]
}
