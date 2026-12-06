// Небольшая база для заявок и промокодов на Upstash Redis (REST). Бесплатный тариф подходит.
// Подключение на Vercel: Storage → Upstash Redis (Marketplace) → Connect to Project. Переменные добавятся сами
// (KV_REST_API_URL / KV_REST_API_TOKEN или UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
// Если базы нет, бот работает по-старому (без /orders, /stats, промокодов и напоминаний).

const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
export const dbOn = () => Boolean(url() && token())

export async function cmd(args: Array<string | number>): Promise<any> {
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
  paidStars?: number // оплата Telegram Stars
  paidTon?: number // оплата в TON (в нанотонах)
  paidAt?: number
  chargeId?: string
  payerId?: string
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
/** Длинный токен для входа одной кнопкой (ссылка из бота). Живёт 5 минут, одноразовый. */
export async function createLoginLink(u: LoginUser): Promise<string> {
  const t = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')
  await cmd(['SET', `login:${t}`, JSON.stringify(u), 'EX', 300])
  return t
}
export async function consumeLoginCode(code: string): Promise<LoginUser | null> {
  if (!/^\d{6}$/.test(code) && !/^[0-9a-f]{24}$/.test(code)) return null
  const v = await cmd(['GET', `login:${code}`])
  if (!v) return null
  await cmd(['DEL', `login:${code}`]) // код одноразовый
  return JSON.parse(v) as LoginUser
}

// ---------- Лента постов (как сообщество VK): пишет только владелец из админки ----------
export type Post = { id: string; text: string; image?: string; pinned?: boolean; createdAt: number; updatedAt: number }

export async function savePost(p: Post) {
  await cmd(['SET', `post:${p.id}`, JSON.stringify(p)])
  await cmd(['ZADD', 'posts', p.createdAt, p.id])
}
export async function getPost(id: string): Promise<Post | null> {
  const v = await cmd(['GET', `post:${id}`])
  return v ? (JSON.parse(v) as Post) : null
}
export async function delPost(id: string) {
  const p = await getPost(id)
  await cmd(['DEL', `post:${id}`, `post:${id}:l`, `post:${id}:v`])
  await cmd(['ZREM', 'posts', id])
  const m = p?.image?.match(/^\/api\/post-img\/([a-f0-9]{10,20})$/)
  if (m) await cmd(['DEL', `postimg:${m[1]}`])
}
export async function listPosts(limit = 100): Promise<Post[]> {
  const ids: string[] = await cmd(['ZREVRANGE', 'posts', 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `post:${i}`)])
  const list = vals.filter(Boolean).map((v) => JSON.parse(v as string) as Post)
  return list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt)
}
/** Лайки и уникальные просмотры (по посетителю). who — id аккаунта или анонимный идентификатор из cookie. */
export async function postStats(id: string, who: string) {
  const [likes, views, liked] = await Promise.all([cmd(['SCARD', `post:${id}:l`]), cmd(['SCARD', `post:${id}:v`]), who ? cmd(['SISMEMBER', `post:${id}:l`, who]) : 0])
  return { likes: Number(likes) || 0, views: Number(views) || 0, liked: Number(liked) === 1 }
}
export async function togglePostLike(id: string, who: string): Promise<boolean> {
  const has = Number(await cmd(['SISMEMBER', `post:${id}:l`, who])) === 1
  await cmd([has ? 'SREM' : 'SADD', `post:${id}:l`, who])
  return !has
}
export async function addPostView(id: string, who: string) {
  await cmd(['SADD', `post:${id}:v`, who])
}
export async function savePostImage(id: string, base64: string, mime: string) {
  await cmd(['SET', `postimg:${id}`, `${mime};${base64}`])
}
export async function getPostImage(id: string): Promise<{ mime: string; data: Buffer } | null> {
  const v: string | null = await cmd(['GET', `postimg:${id}`])
  if (!v) return null
  const i = v.indexOf(';')
  return { mime: v.slice(0, i), data: Buffer.from(v.slice(i + 1), 'base64') }
}

// ---------- Клиенты (кто входил на сайт через бота) и журнал событий ----------
export type SiteUser = { id: string; name: string; username?: string; firstSeen: number; lastSeen: number; logins: number }

/** Запоминаем клиента при входе на сайт */
export async function touchUser(u: { id: string; name: string; username?: string }): Promise<boolean> {
  const old = await getUser(u.id)
  const now = Date.now()
  const rec: SiteUser = { id: u.id, name: u.name, username: u.username, firstSeen: old?.firstSeen ?? now, lastSeen: now, logins: (old?.logins ?? 0) + 1 }
  await cmd(['SET', `user:${u.id}`, JSON.stringify(rec)])
  await cmd(['ZADD', 'users', now, u.id])
  return !old // true, если это первая регистрация
}
export async function getUser(id: string): Promise<SiteUser | null> {
  const v = await cmd(['GET', `user:${id}`])
  return v ? (JSON.parse(v) as SiteUser) : null
}
export async function listUsers(limit = 200): Promise<SiteUser[]> {
  const ids: string[] = await cmd(['ZREVRANGE', 'users', 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `user:${i}`)])
  return vals.filter(Boolean).map((v) => JSON.parse(v as string) as SiteUser)
}
export async function countUsers(): Promise<number> {
  return Number(await cmd(['ZCARD', 'users'])) || 0
}

export type LogKind = 'login' | 'register' | 'order' | 'pay' | 'status' | 'ban' | 'admin' | 'post' | 'review' | 'promo' | 'error'
export type LogRow = { t: number; k: LogKind; m: string }
/** Журнал: последние 500 событий. Никогда не ломает основную работу. */
export async function addLog(k: LogKind, m: string) {
  try {
    if (!dbOn()) return
    await cmd(['LPUSH', 'logs', JSON.stringify({ t: Date.now(), k, m: m.slice(0, 300) })])
    await cmd(['LTRIM', 'logs', 0, 499])
  } catch {
    /* журнал не критичен */
  }
}
export async function listLogs(limit = 200): Promise<LogRow[]> {
  const rows: string[] = (await cmd(['LRANGE', 'logs', 0, limit - 1])) || []
  return rows.map((r) => JSON.parse(r) as LogRow)
}
export async function recordLogin(u: { id: string; name: string; username?: string }, how: 'код' | 'кнопка' | 'VK' | 'VK-бот' | 'Telegram' | 'Пароль') {
  try {
    const first = await touchUser(u)
    await addLog(first ? 'register' : 'login', `${first ? 'Новая регистрация' : 'Вход'}: ${u.name}${u.username ? ' @' + u.username : ''} (id ${u.id}), способ: ${how}`)
  } catch {
    /* не критично */
  }
}

// Профиль клиента в личном кабинете: ник, о себе, контакт по умолчанию, акцентный цвет, своя аватарка
export type Profile = { nick?: string; bio?: string; contact?: string; accent?: string; ava?: number }
export async function getProfile(id: string): Promise<Profile> {
  const v = await cmd(['GET', `prof:${id}`])
  try { return v ? (JSON.parse(v) as Profile) : {} } catch { return {} }
}
export async function setProfile(id: string, p: Profile) {
  await cmd(['SET', `prof:${id}`, JSON.stringify(p)])
}
export async function setUserAvatar(id: string, dataUrl: string | null) {
  if (dataUrl) await cmd(['SET', `uava:${id}`, dataUrl])
  else await cmd(['DEL', `uava:${id}`])
}
export async function getUserAvatar(id: string): Promise<string | null> {
  return (await cmd(['GET', `uava:${id}`])) || null
}

// Темы в группе владельца: у каждой заявки своя тема (форум-группа)
export async function setOrderTopic(orderId: string, thread: number) {
  await cmd(['SET', `topic:o:${orderId}`, String(thread)])
  await cmd(['SET', `topic:t:${thread}`, orderId])
}
export async function getOrderTopic(orderId: string): Promise<number | undefined> {
  const v = await cmd(['GET', `topic:o:${orderId}`])
  return v ? Number(v) : undefined
}
export async function orderIdByTopic(thread: number): Promise<string | null> {
  return (await cmd(['GET', `topic:t:${thread}`])) || null
}

// ---------- Каталог модов (оружие, звуки, погоды и т.д.): хранится в базе, добавляется из админки ----------
export type Mod = { id: string; title: string; cat: string; author: string; desc: string; images: string[]; link: string; shown: boolean; createdAt: number; updatedAt: number; baseDownloads?: number }
export async function saveMod(m: Mod) {
  await cmd(['SET', `mod:${m.id}`, JSON.stringify(m)])
  await cmd(['ZADD', 'mods', m.createdAt, m.id])
}
export async function getMod(id: string): Promise<Mod | null> {
  const v = await cmd(['GET', `mod:${id}`])
  return v ? (JSON.parse(v) as Mod) : null
}
export async function delMod(id: string) {
  const m = await getMod(id)
  await cmd(['DEL', `mod:${id}`, `mod:${id}:d`, `mod:${id}:v`])
  await cmd(['ZREM', 'mods', id])
  const mf = m?.link?.match(/^\/api\/mods\/file\/([a-f0-9]{10,20})$/)
  if (mf) await delModFile(mf[1]).catch(() => {})
  for (const c of await listModComments(id, 500).catch(() => [])) await delModComment(c.id)
  for (const im of m?.images || []) {
    const k = im.match(/^\/api\/post-img\/([a-f0-9]{10,20})$/)
    if (k) await cmd(['DEL', `postimg:${k[1]}`])
  }
}
export async function listMods(limit = 500): Promise<Array<Mod & { downloads: number; views: number }>> {
  const ids: string[] = await cmd(['ZREVRANGE', 'mods', 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `mod:${i}`)])
  const ds: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `mod:${i}:d`)])
  const vs: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `mod:${i}:v`)])
  const out: Array<Mod & { downloads: number; views: number }> = []
  vals.forEach((v, i) => {
    if (!v) return
    const m = JSON.parse(v) as Mod
    out.push({ ...m, downloads: (m.baseDownloads || 0) + (Number(ds?.[i]) || 0), views: Number(vs?.[i]) || 0 })
  })
  return out
}
export async function bumpMod(id: string, what: 'd' | 'v') {
  await cmd(['INCR', `mod:${id}:${what}`])
}

// ---------- Файлы модов (до 25 МБ, кусками по 512 КБ в базе) ----------
export type ModFile = { id: string; name: string; size: number; chunks: number; mime: string }
export const MOD_FILE_MAX = 25 * 1024 * 1024
export async function putModChunk(id: string, i: number, b64: string) {
  await cmd(['SET', `mfc:${id}:${i}`, b64])
}
export async function getModChunk(id: string, i: number): Promise<Buffer | null> {
  const v: string | null = await cmd(['GET', `mfc:${id}:${i}`])
  return v ? Buffer.from(v, 'base64') : null
}
export async function saveModFile(f: ModFile) {
  await cmd(['SET', `mfile:${f.id}`, JSON.stringify(f)])
}
export async function getModFile(id: string): Promise<ModFile | null> {
  const v = await cmd(['GET', `mfile:${id}`])
  return v ? (JSON.parse(v) as ModFile) : null
}
export async function delModFile(id: string) {
  const f = await getModFile(id)
  const n = f?.chunks ?? 60
  for (let i = 0; i < n; i++) await cmd(['DEL', `mfc:${id}:${i}`])
  await cmd(['DEL', `mfile:${id}`])
}

// ---------- Избранное и комментарии к модам (только для вошедших) ----------
export async function favToggle(uid: string, modId: string): Promise<boolean> {
  const has = Number(await cmd(['SISMEMBER', `fav:${uid}`, modId])) === 1
  await cmd([has ? 'SREM' : 'SADD', `fav:${uid}`, modId])
  await cmd([has ? 'SREM' : 'SADD', `favm:${modId}`, uid])
  return !has
}
export async function favList(uid: string): Promise<string[]> {
  return ((await cmd(['SMEMBERS', `fav:${uid}`])) as string[]) || []
}
export async function favCount(modId: string): Promise<number> {
  return Number(await cmd(['SCARD', `favm:${modId}`])) || 0
}
export type ModComment = { id: string; modId: string; uid: string; name: string; photo?: string; text: string; createdAt: number }
export async function addModComment(c: ModComment) {
  await cmd(['SET', `modcm:${c.id}`, JSON.stringify(c)])
  await cmd(['ZADD', `modc:${c.modId}`, c.createdAt, c.id])
}
export async function listModComments(modId: string, limit = 100): Promise<ModComment[]> {
  const ids: string[] = await cmd(['ZREVRANGE', `modc:${modId}`, 0, limit - 1])
  if (!ids || !ids.length) return []
  const vals: Array<string | null> = await cmd(['MGET', ...ids.map((i) => `modcm:${i}`)])
  return vals.filter(Boolean).map((v) => JSON.parse(v as string) as ModComment)
}
export async function getModComment(id: string): Promise<ModComment | null> {
  const v = await cmd(['GET', `modcm:${id}`])
  return v ? (JSON.parse(v) as ModComment) : null
}
export async function delModComment(id: string) {
  const c = await getModComment(id)
  if (!c) return
  await cmd(['DEL', `modcm:${id}`])
  await cmd(['ZREM', `modc:${c.modId}`, id])
}
export async function countModComments(modId: string): Promise<number> {
  return Number(await cmd(['ZCARD', `modc:${modId}`])) || 0
}
