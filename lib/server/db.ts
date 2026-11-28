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
}

export async function saveOrder(o: Order) {
  await cmd(['SET', `order:${o.id}`, JSON.stringify(o)])
  await cmd(['ZADD', 'orders', o.createdAt, o.id])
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
export type Promo = { code: string; type: 'percent' | 'fixed'; value: number; max: number }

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
