// Небольшая база для заявок и промокодов на Upstash Redis (REST). Бесплатный тариф подходит.
// Подключение на Vercel: Storage → Upstash Redis (Marketplace) → Connect to Project. Переменные добавятся сами
// (KV_REST_API_URL / KV_REST_API_TOKEN или UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
// Если базы нет, бот работает по-старому (без /orders, /stats, промокодов и напоминаний).

const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
export const dbOn = () => Boolean(url() && token())

async function cmd(args: Array<string | number>): Promise<any> {
  const r = await fetch(url()!, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    cache: 'no-store',
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(j.error || 'db error')
  return j.result
}

export type OrderStatus = 'n' | 'w' | 'p' | 'd' | 'x'
export type Order = {
  id: string
  text: string
  contact: string
  total: number // цена до скидки
  discount: number
  final: number // к оплате
  promo?: string
  status: OrderStatus
  createdAt: number
  updatedAt: number
  clientChat?: string
  lastRemind?: number
  reviewId?: string
  deliveredAt?: number
  tgId?: string // Telegram-аккаунт, если клиент вошёл на сайте через Telegram
}

export async function saveOrder(o: Order) {
  await cmd(['SET', `order:${o.id}`, JSON.stringify(o)])
  await cmd(['ZADD', 'orders', o.createdAt, o.id])
  if (o.tgId) await cmd(['ZADD', `uorders:${o.tgId}`, o.createdAt, o.id])
}

export async function listUserOrders(tgId: string, limit = 30): Promise<Order[]> {
  const ids: string[] = await cmd(['ZREVRANGE', `uorders:${tgId}`, 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `order:${i}`)])
  return vals.filter(Boolean).map((v) => JSON.parse(v as string) as Order)
}

export async function getOrder(id: string): Promise<Order | null> {
  const v = await cmd(['GET', `order:${id}`])
  return v ? (JSON.parse(v) as Order) : null
}

export async function patchOrder(id: string, patch: Partial<Order>): Promise<Order | null> {
  const o = await getOrder(id)
  if (!o) return null
  const n = { ...o, ...patch, updatedAt: patch.updatedAt ?? Date.now() }
  await cmd(['SET', `order:${id}`, JSON.stringify(n)])
  return n
}

export async function listOrders(limit = 200): Promise<Order[]> {
  const ids: string[] = await cmd(['ZREVRANGE', 'orders', 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `order:${i}`)])
  return vals.filter(Boolean).map((v) => JSON.parse(v as string) as Order)
}

// ---- промокоды ----
export type Promo = { code: string; type: 'percent' | 'fixed'; value: number; max: number; off?: boolean }

export async function setPromo(p: Promo) {
  await cmd(['SET', `promo:${p.code}`, JSON.stringify(p)])
  await cmd(['SADD', 'promos', p.code])
}
export async function delPromo(code: string) {
  await cmd(['DEL', `promo:${code}`, `promo:${code}:used`])
  await cmd(['SREM', 'promos', code])
}
export async function getPromo(code: string): Promise<(Promo & { used: number }) | null> {
  const v = await cmd(['GET', `promo:${code}`])
  if (!v) return null
  const used = Number((await cmd(['GET', `promo:${code}:used`])) || 0)
  return { ...(JSON.parse(v) as Promo), used }
}
export async function listPromos() {
  const codes: string[] = await cmd(['SMEMBERS', 'promos'])
  const out = []
  for (const c of (codes || []).sort()) {
    const p = await getPromo(c)
    if (p) out.push(p)
  }
  return out
}
export async function usePromo(code: string) {
  await cmd(['INCR', `promo:${code}:used`])
}

// Результат применения промокода к сумме
export async function checkPromo(codeRaw: string, total: number) {
  const code = String(codeRaw || '').trim().toUpperCase()
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return { ok: false as const, error: 'not_found' }
  const p = await getPromo(code)
  if (!p) return { ok: false as const, error: 'not_found' }
  if (p.off) return { ok: false as const, error: 'not_found' }
  if (p.max > 0 && p.used >= p.max) return { ok: false as const, error: 'exhausted' }
  const discount = p.type === 'percent' ? Math.round((total * p.value) / 100) : Math.min(p.value, total)
  return { ok: true as const, code, discount, final: Math.max(0, total - discount), label: p.type === 'percent' ? `−${p.value}%` : `−${p.value} ₽` }
}

// Ограничитель «не чаще раза в N секунд» (для автоответов). Без базы работает в памяти (на один экземпляр).
const mem = new Map<string, number>()
export async function once(key: string, seconds: number): Promise<boolean> {
  if (dbOn()) {
    try {
      return (await cmd(['SET', `once:${key}`, '1', 'EX', seconds, 'NX'])) === 'OK'
    } catch {
      /* падаем на память */
    }
  }
  const now = Date.now()
  if ((mem.get(key) || 0) > now) return false
  mem.set(key, now + seconds * 1000)
  if (mem.size > 1000) mem.clear()
  return true
}

export async function getFlag(key: string) {
  return dbOn() ? Boolean(await cmd(['GET', `flag:${key}`])) : false
}
export async function setFlag(key: string, on: boolean) {
  if (on) await cmd(['SET', `flag:${key}`, '1'])
  else await cmd(['DEL', `flag:${key}`])
}

// ---- отзывы клиентов (из бота) ----
export type BotReview = {
  id: string
  orderId: string
  chat: string
  name: string
  avatar?: string // file_id фото профиля Telegram
  stars: number
  text: string
  shown: boolean // показывать на сайте
  createdAt: number
}
export async function saveReview(r: BotReview) {
  await cmd(['SET', `review:${r.id}`, JSON.stringify(r)])
  await cmd(['ZADD', 'reviews', r.createdAt, r.id])
}
export async function getReview(id: string): Promise<BotReview | null> {
  const v = await cmd(['GET', `review:${id}`])
  return v ? (JSON.parse(v) as BotReview) : null
}
export async function listReviews(limit = 100): Promise<BotReview[]> {
  const ids: string[] = await cmd(['ZREVRANGE', 'reviews', 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `review:${i}`)])
  return vals.filter(Boolean).map((v) => JSON.parse(v as string) as BotReview)
}

// Временное состояние (ожидание ответа): ключ → строка со сроком жизни
export async function setTemp(key: string, value: string, seconds: number) {
  await cmd(['SET', `tmp:${key}`, value, 'EX', seconds])
}
export async function getTemp(key: string): Promise<string | null> {
  return (await cmd(['GET', `tmp:${key}`])) || null
}
export async function delTemp(key: string) {
  await cmd(['DEL', `tmp:${key}`])
}

// Проверка базы для команды /db: пишет, читает и возвращает текст ошибки, если что-то не так
export async function dbPing(): Promise<string> {
  if (!dbOn()) return 'База не подключена: нет переменных KV_REST_API_URL / KV_REST_API_TOKEN.'
  try {
    await cmd(['SET', 'ping', String(Date.now()), 'EX', 60])
    const v = await cmd(['GET', 'ping'])
    const n = await cmd(['ZCARD', 'orders'])
    return v ? `База работает. Заявок в базе: ${n}.` : 'База ответила, но чтение пустое.'
  } catch (e) {
    return `Ошибка базы: ${(e as Error).message}`
  }
}

// ---- счётчик «не больше N раз за окно» (антиспам) ----
export async function hit(key: string, windowSec: number): Promise<number> {
  const k = `hit:${key}`
  const n = Number(await cmd(['INCR', k]))
  if (n === 1) await cmd(['EXPIRE', k, windowSec])
  return n
}

// ---- чёрный список: id вида "id:123" и ники вида "u:name" ----
export const banKeyId = (id: string | number) => `id:${String(id).trim()}`
export const banKeyUser = (name: string) =>
  `u:${String(name).trim().replace(/^(https?:\/\/)?(t\.me\/|telegram\.me\/)/i, '').replace(/^@/, '').toLowerCase()}`
export async function ban(key: string) {
  await cmd(['SADD', 'bans', key])
}
export async function unban(key: string) {
  await cmd(['SREM', 'bans', key])
}
export async function listBans(): Promise<string[]> {
  return ((await cmd(['SMEMBERS', 'bans'])) || []).sort()
}
export async function isBanned(keys: string[]): Promise<boolean> {
  for (const k of keys.filter(Boolean)) {
    if (Number(await cmd(['SISMEMBER', 'bans', k]))) return true
  }
  return false
}

// ---- подписчики рассылки: те, кто нажал Start в боте ----
export async function subscribe(chat: string, name: string) {
  await cmd(['SADD', 'subs', chat])
  await cmd(['HSET', 'subnames', chat, name.slice(0, 60)])
}
export async function unsubscribe(chat: string) {
  await cmd(['SREM', 'subs', chat])
}
export async function listSubs(): Promise<string[]> {
  return (await cmd(['SMEMBERS', 'subs'])) || []
}
export async function countSubs(): Promise<number> {
  return Number(await cmd(['SCARD', 'subs'])) || 0
}

// ---- промокод привязан к аккаунту: работает и в боте, и на сайте ----
export async function checkPromoFor(codeRaw: string, total: number, tgId?: string) {
  const r = await checkPromo(codeRaw, total)
  if (r.ok && tgId && Number(await cmd(['SISMEMBER', `promo:${r.code}:users`, tgId]))) return { ok: false as const, error: 'used' }
  return r
}
export async function markPromoUsed(code: string, tgId: string) {
  await cmd(['SADD', `promo:${code}:users`, tgId]) // один аккаунт использует код один раз
  const cur = await cmd(['GET', `acct:${tgId}:promo`])
  if (cur === code) await cmd(['DEL', `acct:${tgId}:promo`])
}
export async function setAcctPromo(tgId: string, code: string | null) {
  if (code) await cmd(['SET', `acct:${tgId}:promo`, code])
  else await cmd(['DEL', `acct:${tgId}:promo`])
}
export async function getAcctPromo(tgId: string): Promise<string | null> {
  return (await cmd(['GET', `acct:${tgId}:promo`])) || null
}

// ---- одноразовые коды входа, которые выдаёт бот ----
export type LoginUser = { id: string; name: string; username?: string; photo?: string }
export async function createLoginCode(u: LoginUser): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = String(Math.floor(100000 + Math.random() * 900000))
    if ((await cmd(['SET', `login:${code}`, JSON.stringify(u), 'EX', 300, 'NX'])) === 'OK') return code
  }
  throw new Error('code_collision')
}
export async function consumeLoginCode(code: string): Promise<LoginUser | null> {
  if (!/^\d{6}$/.test(code)) return null
  const v = await cmd(['GET', `login:${code}`])
  if (!v) return null
  await cmd(['DEL', `login:${code}`]) // код одноразовый
  return JSON.parse(v) as LoginUser
}
