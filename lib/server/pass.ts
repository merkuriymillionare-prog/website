import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { cmd } from '@/lib/server/db'

// Логин + пароль с обязательным подтверждением в Telegram-боте.
// Аккаунт привязан к Telegram ID (uid), поэтому заказы, чат с мастером и промокоды работают как раньше.

const scrypt = (pw: string, salt: Buffer, n: number) =>
  new Promise<Buffer>((res, rej) => scryptCb(pw, salt, 32, { N: n, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))))

const N = 16384
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16)
  return `s1$${N}$${salt.toString('base64')}$${(await scrypt(pw, salt, N)).toString('base64')}`
}
export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  // для несуществующего логина считаем такой же хэш, чтобы нельзя было узнать по времени, есть ли он
  const parts = (stored || 's1$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=').split('$')
  if (parts[0] !== 's1') return false
  const calc = await scrypt(pw, Buffer.from(parts[2], 'base64'), Number(parts[1]))
  const want = Buffer.from(parts[3], 'base64')
  return stored != null && calc.length === want.length && timingSafeEqual(calc, want)
}

const COMMON = new Set(['password', 'qwerty123', '12345678', '123456789', '1234567890', 'qwertyuiop', 'password1', 'iloveyou', '11111111', '00000000', 'qwerty12', 'admin123', 'йцукенгшщ', 'qazwsxedc', '1q2w3e4r', 'zaq12wsx', 'abc12345', 'password123'])
export function checkLogin(v: unknown): string | null {
  const s = String(v || '').trim().toLowerCase()
  return /^[a-z0-9_]{3,24}$/.test(s) ? s : null
}
export function weakPassword(pw: string, login = ''): string | null {
  if (pw.length < 8) return 'Пароль короче 8 символов.'
  if (pw.length > 128) return 'Пароль слишком длинный.'
  if (COMMON.has(pw.toLowerCase())) return 'Слишком простой пароль, придумай другой.'
  if (/^(.)\1+$/.test(pw)) return 'Слишком простой пароль, придумай другой.'
  if (login && pw.toLowerCase().includes(login)) return 'Пароль не должен содержать логин.'
  if (/^\d+$/.test(pw)) return 'Добавь в пароль буквы.'
  return null
}

export type Cred = { uid: string; hash: string; created: number }
export const getCred = async (login: string): Promise<Cred | null> => {
  const v = await cmd(['GET', `cred:${login}`])
  try { return v ? JSON.parse(v) : null } catch { return null }
}
export const loginOf = async (uid: string): Promise<string | null> => (await cmd(['GET', `ucred:${uid}`])) || null
export async function setCred(uid: string, login: string, hash: string) {
  const old = await loginOf(uid)
  if (old && old !== login) await cmd(['DEL', `cred:${old}`])
  await cmd(['SET', `cred:${login}`, JSON.stringify({ uid, hash, created: Date.now() })])
  await cmd(['SET', `ucred:${uid}`, login])
}
export async function delCred(uid: string) {
  const l = await loginOf(uid)
  if (l) await cmd(['DEL', `cred:${l}`])
  await cmd(['DEL', `ucred:${uid}`])
}

const rid = (n = 16) => randomBytes(n).toString('hex')

// ожидающая регистрация (ждём, пока владелец логина нажмёт Start в боте)
export type Pending = { login: string; hash: string }
export async function createPending(p: Pending): Promise<string> {
  const t = rid()
  await cmd(['SET', `reg:${t}`, JSON.stringify(p), 'EX', 900])
  return t
}
export async function takePending(t: string): Promise<Pending | null> {
  if (!/^[0-9a-f]{32}$/.test(t)) return null
  const v = await cmd(['GET', `reg:${t}`])
  if (!v) return null
  await cmd(['DEL', `reg:${t}`])
  try { return JSON.parse(v) } catch { return null }
}
export const pendingExists = async (t: string) => /^[0-9a-f]{32}$/.test(t) && !!(await cmd(['GET', `reg:${t}`]))

// запрос на вход: сайт ждёт, пока в боте нажмут «Это я»
export type Challenge = { uid: string; name: string; username?: string; photo?: string; status: 'wait' | 'ok' | 'no'; why?: string }
export async function createChallenge(c: Omit<Challenge, 'status'>, id = rid(), ttl = 180): Promise<string> {
  await cmd(['SET', `lch:${id}`, JSON.stringify({ ...c, status: 'wait' }), 'EX', ttl])
  return id
}
export async function getChallenge(id: string): Promise<Challenge | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null
  const v = await cmd(['GET', `lch:${id}`])
  try { return v ? JSON.parse(v) : null } catch { return null }
}
export async function setChallenge(id: string, c: Challenge, ttl = 180) {
  await cmd(['SET', `lch:${id}`, JSON.stringify(c), 'EX', ttl])
}
export const dropChallenge = (id: string) => cmd(['DEL', `lch:${id}`])

// сброс пароля
export async function createReset(uid: string): Promise<string> {
  const t = rid(20)
  await cmd(['SET', `rst:${t}`, uid, 'EX', 600])
  return t
}
export async function takeReset(t: string): Promise<string | null> {
  if (!/^[0-9a-f]{40}$/.test(t)) return null
  const v = await cmd(['GET', `rst:${t}`])
  if (!v) return null
  await cmd(['DEL', `rst:${t}`])
  return String(v)
}
export const resetExists = async (t: string) => /^[0-9a-f]{40}$/.test(t) && !!(await cmd(['GET', `rst:${t}`]))
