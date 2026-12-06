import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { cmd, dbOn } from '@/lib/server/db'

// Сессии хранятся НА СЕРВЕРЕ (Redis). В cookie лежит только случайный 256-битный идентификатор,
// в базе — его SHA-256, поэтому утечка базы не даёт готовых cookie, а сессию можно отозвать в любой момент.
// Ни одного секрета для подписи нет, а значит подделать сессию без доступа к Redis нельзя.

const PROD = process.env.NODE_ENV === 'production'
export const COOKIE = PROD ? '__Host-nw_sid' : 'nw_sid'
const IDLE = 14 * 24 * 3600 // без активности сессия умирает через 14 дней
const ABSOLUTE = 60 * 24 * 3600 // и в любом случае через 60 дней нужно войти заново
const MAX_PER_USER = 10 // одновременно не больше 10 устройств, самые старые выходят

export type SessionUser = { id: string; name: string; username?: string; photo?: string }
export type SessionInfo = { h: string; created: number; last: number; device: string; place: string; how: string; current?: boolean }
type Rec = SessionUser & { created: number; last: number; device: string; place: string; how: string }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const cookieSid = (req: Request) => {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})`))
  return m ? m[1] : ''
}

export function clientIp(req: Request): string {
  return (req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0] || 'unknown').trim()
}

/** «Chrome · Windows» из User-Agent — только для списка устройств */
export function deviceName(ua: string): string {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /YaBrowser/.test(ua) ? 'Яндекс' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Браузер'
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  return o ? `${b} · ${o}` : b
}
function placeOf(req: Request): string {
  const c = req.headers.get('x-vercel-ip-country') || ''
  let city = req.headers.get('x-vercel-ip-city') || ''
  try { city = decodeURIComponent(city) } catch { /* как есть */ }
  return [city, c].filter(Boolean).join(', ')
}

/** Создаёт сессию и возвращает значение cookie. true во втором поле — устройство новое (нужно предупредить владельца). */
export async function createSession(req: Request, u: SessionUser, how: string): Promise<{ sid: string; newDevice: boolean; device: string; place: string }> {
  const sid = randomBytes(32).toString('base64url')
  const h = sha(sid)
  const now = Date.now()
  const ua = req.headers.get('user-agent') || ''
  const device = deviceName(ua)
  const place = placeOf(req)
  const rec: Rec = { id: u.id, name: u.name, username: u.username, photo: u.photo, created: now, last: now, device, place, how }
  await cmd(['SET', `sess:${h}`, JSON.stringify(rec), 'EX', ABSOLUTE])
  await cmd(['ZADD', `usess:${u.id}`, now, h])
  // «новое устройство» = среди других живых сессий нет такого же браузера+ОС (а сами сессии есть)
  const known: string[] = ((await cmd(['ZRANGE', `usess:${u.id}`, 0, -1])) || []).filter((x: string) => x !== h)
  let newDevice = false
  if (known.length) {
    const vals: Array<string | null> = await cmd(['MGET', ...known.map((x) => `sess:${x}`)])
    const alive: string[] = []
    let same = false
    known.forEach((x, i) => {
      if (!vals[i]) return void cmd(['ZREM', `usess:${u.id}`, x]) // отозванная/истёкшая — убираем из списка
      alive.push(x)
      try { if (JSON.parse(vals[i] as string).device === device) same = true } catch { /* пропуск */ }
    })
    newDevice = alive.length > 0 && !same
    const extra = alive.length + 1 - MAX_PER_USER
    for (const d of alive.slice(0, Math.max(0, extra))) {
      await cmd(['DEL', `sess:${d}`])
      await cmd(['ZREM', `usess:${u.id}`, d])
    }
  }
  return { sid, newDevice, device, place }
}

export async function readSession(req: Request): Promise<(SessionUser & { sid: string }) | null> {
  const sid = cookieSid(req)
  if (!sid || !dbOn()) return null
  try {
    const h = sha(sid)
    const raw = await cmd(['GET', `sess:${h}`])
    if (!raw) return null
    const r = JSON.parse(raw) as Rec
    const now = Date.now()
    if (!r.id || now - r.created > ABSOLUTE * 1000 || now - r.last > IDLE * 1000) {
      await cmd(['DEL', `sess:${h}`])
      return null
    }
    if (now - r.last > 3600_000) {
      // раз в час продлеваем «простой» и обновляем время активности
      r.last = now
      await cmd(['SET', `sess:${h}`, JSON.stringify(r), 'EX', Math.max(60, ABSOLUTE - Math.floor((now - r.created) / 1000))])
    }
    return { id: String(r.id), name: String(r.name || ''), username: r.username || undefined, photo: r.photo || undefined, sid: h }
  } catch {
    return null
  }
}

export async function listSessions(uid: string, current?: string): Promise<SessionInfo[]> {
  const hs: string[] = (await cmd(['ZREVRANGE', `usess:${uid}`, 0, 30])) || []
  if (!hs.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...hs.map((x) => `sess:${x}`)])
  const out: SessionInfo[] = []
  hs.forEach((h, i) => {
    if (!vals[i]) return
    const r = JSON.parse(vals[i] as string) as Rec
    out.push({ h: h.slice(0, 16), created: r.created, last: r.last, device: r.device, place: r.place, how: r.how, current: h === current })
  })
  return out.sort((a, b) => b.last - a.last)
}
/** Завершить одну сессию по короткому id (первые 16 символов хэша) */
export async function endSession(uid: string, short: string): Promise<boolean> {
  const hs: string[] = (await cmd(['ZRANGE', `usess:${uid}`, 0, -1])) || []
  const h = hs.find((x) => x.startsWith(short) && short.length >= 16)
  if (!h) return false
  await cmd(['DEL', `sess:${h}`])
  await cmd(['ZREM', `usess:${uid}`, h])
  return true
}
/** Выйти на всех устройствах (кроме, при желании, текущего) */
export async function endAllSessions(uid: string, except?: string): Promise<number> {
  const hs: string[] = (await cmd(['ZRANGE', `usess:${uid}`, 0, -1])) || []
  let n = 0
  for (const h of hs) {
    if (h === except) continue
    await cmd(['DEL', `sess:${h}`])
    await cmd(['ZREM', `usess:${uid}`, h])
    n++
  }
  return n
}

export const cookieHeader = (value: string, clear = false) =>
  `${COOKIE}=${clear ? '' : value}; Path=/; HttpOnly; SameSite=Lax; ${PROD ? 'Secure; ' : ''}Max-Age=${clear ? 0 : IDLE}`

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
