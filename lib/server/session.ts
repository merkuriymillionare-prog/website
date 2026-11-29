import { createHash, createHmac, timingSafeEqual } from 'crypto'

// Вход через Telegram Login Widget: проверяем подпись Telegram и выдаём свою подписанную cookie.
// Подпись сессии: SESSION_SECRET (если задан) или токен бота. Смена токена выкинет всех из аккаунтов, это нормально.

export const COOKIE = 'nw_session'
const MAX_AGE = 30 * 24 * 3600

export type SessionUser = { id: string; name: string; username?: string; photo?: string }

const key = () => createHash('sha256').update('nw-session:' + (process.env.SESSION_SECRET || process.env.TG_BOT_TOKEN || '')).digest()
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const sig = (body: string) => createHmac('sha256', key()).update(body).digest('base64url')

export function signSession(u: SessionUser): string {
  const body = b64(JSON.stringify({ ...u, exp: Math.floor(Date.now() / 1000) + MAX_AGE }))
  return `${body}.${sig(body)}`
}

export function readSession(req: Request): SessionUser | null {
  if (!process.env.TG_BOT_TOKEN && !process.env.SESSION_SECRET) return null
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))
  if (!m) return null
  const [body, s] = decodeURIComponent(m[1]).split('.')
  if (!body || !s) return null
  const good = sig(body)
  if (s.length !== good.length || !timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null
  try {
    const j = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (!j.id || !j.exp || j.exp < Date.now() / 1000) return null
    return { id: String(j.id), name: String(j.name || ''), username: j.username || undefined, photo: j.photo || undefined }
  } catch {
    return null
  }
}

export const cookieHeader = (value: string, clear = false) =>
  `${COOKIE}=${clear ? '' : encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; ${process.env.NODE_ENV === 'production' ? 'Secure; ' : ''}Max-Age=${clear ? 0 : MAX_AGE}`

// Проверка данных от Telegram Login Widget: https://core.telegram.org/widgets/login#checking-authorization
export function verifyTelegramLogin(params: Record<string, string>): SessionUser | null {
  const token = process.env.TG_BOT_TOKEN
  const hash = params.hash
  if (!token || !hash || !params.id) return null
  const data = Object.keys(params)
    .filter((k) => k !== 'hash')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('\n')
  const secret = createHash('sha256').update(token).digest()
  const good = createHmac('sha256', secret).update(data).digest('hex')
  if (hash.length !== good.length || !timingSafeEqual(Buffer.from(hash), Buffer.from(good))) return null
  const age = Date.now() / 1000 - Number(params.auth_date || 0)
  if (!(age >= 0 && age < 86400)) return null // данные входа старше суток не принимаем
  const name = [params.first_name, params.last_name].filter(Boolean).join(' ').slice(0, 60) || 'Клиент'
  return { id: String(params.id), name, username: params.username || undefined, photo: params.photo_url || undefined }
}
