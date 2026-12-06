import { cmd } from '@/lib/server/db'

// Discord-бот-модератор: настройки хранятся на сайте (админка → Discord), сам бот (discord-bot/bot.py) работает у тебя на ПК/сервере,
// раз в минуту забирает настройки и очередь команд, а события присылает обратно.

// all: правило действует во всех каналах; иначе только в перечисленных channels
export type Rule = { on: boolean; action: 'delete' | 'warn'; all: boolean; channels: string[]; roles: string[] }
export type DcCfg = {
  logChannel: string
  warnLimit: number // после стольки предупреждений выдаётся тайм-аут
  timeoutMin: number
  exemptRoles: string[] // эти роли не проверяются ни одним правилом
  autoRole: string // роль новичкам
  minAgeDays: number // 0 — выключено; аккаунты моложе N дней кикаются при входе
  raid: { on: boolean; joins: number; seconds: number; action: 'alert' | 'kick' } // массовый наплыв новичков
  welcome: { on: boolean; channel: string; text: string }
  logs: { deletes: boolean; edits: boolean } // писать в канал журнала удалённые и изменённые сообщения
  ticket: { on: boolean; category: string; role: string } // тикеты: категория для каналов и роль поддержки
  replies: Array<{ trigger: string; text: string }> // автоответы: слово → ответ
  rules: {
    links: Rule & { allow: string[] }
    invites: Rule
    images: Rule
    files: Rule
    words: Rule & { list: string[] }
    badlinks: Rule & { list: string[] } // домены-скамеры, блокируются всегда
    caps: Rule & { minLen: number; percent: number }
    spam: Rule & { count: number; seconds: number }
    mentions: Rule & { max: number }
    emoji: Rule & { max: number }
    dupes: Rule & { count: number }
  }
}
const R = (): Rule => ({ on: false, action: 'delete', all: true, channels: [], roles: [] })
export const defaultCfg = (): DcCfg => ({
  logChannel: '',
  warnLimit: 3,
  timeoutMin: 30,
  exemptRoles: [],
  autoRole: '',
  minAgeDays: 0,
  raid: { on: false, joins: 8, seconds: 20, action: 'alert' },
  welcome: { on: false, channel: '', text: 'Привет, {user}! Добро пожаловать на {server}.' },
  logs: { deletes: false, edits: false },
  ticket: { on: false, category: '', role: '' },
  replies: [],
  rules: {
    links: { ...R(), allow: [] },
    invites: R(),
    images: R(),
    files: R(),
    words: { ...R(), list: [] },
    badlinks: { ...R(), action: 'warn', list: [] },
    caps: { ...R(), minLen: 12, percent: 70 },
    spam: { ...R(), count: 5, seconds: 6 },
    mentions: { ...R(), max: 5 },
    emoji: { ...R(), max: 8 },
    dupes: { ...R(), count: 3 },
  },
})

const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^\d{5,25}$/.test(x)).slice(0, 100) : [])
const num = (v: unknown, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || d))
const strs = (v: unknown, n = 200) => (Array.isArray(v) ? v.map((x) => String(x).trim().toLowerCase().slice(0, 60)).filter(Boolean).slice(0, n) : [])
function rule(v: any): Rule {
  const channels = ids(v?.channels)
  // старые настройки без поля all: пустой список каналов означал «везде»
  const all = typeof v?.all === 'boolean' ? v.all : channels.length === 0
  return { on: !!v?.on, action: v?.action === 'warn' ? 'warn' : 'delete', all, channels, roles: ids(v?.roles) }
}
export function sanitizeCfg(v: any): DcCfg {
  const d = defaultCfg()
  const r = v?.rules || {}
  return {
    logChannel: /^\d{5,25}$/.test(String(v?.logChannel)) ? String(v.logChannel) : '',
    warnLimit: num(v?.warnLimit, d.warnLimit, 1, 20),
    timeoutMin: num(v?.timeoutMin, d.timeoutMin, 1, 40320),
    exemptRoles: ids(v?.exemptRoles),
    autoRole: /^\d{5,25}$/.test(String(v?.autoRole)) ? String(v.autoRole) : '',
    minAgeDays: num(v?.minAgeDays, 0, 0, 365),
    raid: { on: !!v?.raid?.on, joins: num(v?.raid?.joins, 8, 3, 100), seconds: num(v?.raid?.seconds, 20, 5, 600), action: v?.raid?.action === 'kick' ? 'kick' : 'alert' },
    welcome: { on: !!v?.welcome?.on, channel: /^\d{5,25}$/.test(String(v?.welcome?.channel)) ? String(v.welcome.channel) : '', text: String(v?.welcome?.text ?? d.welcome.text).slice(0, 500) },
    logs: { deletes: !!v?.logs?.deletes, edits: !!v?.logs?.edits },
    ticket: { on: !!v?.ticket?.on, category: /^\d{5,25}$/.test(String(v?.ticket?.category)) ? String(v.ticket.category) : '', role: /^\d{5,25}$/.test(String(v?.ticket?.role)) ? String(v.ticket.role) : '' },
    replies: (Array.isArray(v?.replies) ? v.replies : []).slice(0, 40).map((x: any) => ({ trigger: String(x?.trigger || '').trim().toLowerCase().slice(0, 60), text: String(x?.text || '').slice(0, 1500) })).filter((x: any) => x.trigger && x.text),
    rules: {
      links: { ...rule(r.links), allow: strs(r.links?.allow, 50) },
      invites: rule(r.invites),
      images: rule(r.images),
      files: rule(r.files),
      words: { ...rule(r.words), list: strs(r.words?.list) },
      badlinks: { ...rule(r.badlinks), list: strs(r.badlinks?.list, 300) },
      caps: { ...rule(r.caps), minLen: num(r.caps?.minLen, 12, 5, 200), percent: num(r.caps?.percent, 70, 30, 100) },
      spam: { ...rule(r.spam), count: num(r.spam?.count, 5, 3, 30), seconds: num(r.spam?.seconds, 6, 2, 60) },
      mentions: { ...rule(r.mentions), max: num(r.mentions?.max, 5, 2, 50) },
      emoji: { ...rule(r.emoji), max: num(r.emoji?.max, 8, 2, 50) },
      dupes: { ...rule(r.dupes), count: num(r.dupes?.count, 3, 2, 10) },
    },
  }
}

export type DcGuild = { id: string; name: string; channels: Array<{ id: string; name: string }>; roles: Array<{ id: string; name: string }>; categories?: Array<{ id: string; name: string }>; members?: number }
export type DcAction = { id: string; guild: string; kind: 'ban' | 'unban' | 'kick' | 'timeout' | 'untimeout' | 'purge' | 'say' | 'warn' | 'slowmode' | 'lock' | 'unlock' | 'role_add' | 'role_remove' | 'resetwarn' | 'panel' | 'ticket_panel'; user?: string; role?: string; roles?: string[]; minutes?: number; reason?: string; channel?: string; count?: number; text?: string; createdAt: number }
export type DcEvent = { t: number; guild: string; kind: string; user?: string; userName?: string; text: string }

export async function getCfg(gid: string): Promise<DcCfg> {
  const v = await cmd(['GET', `dc:cfg:${gid}`])
  try { return v ? sanitizeCfg(JSON.parse(v)) : defaultCfg() } catch { return defaultCfg() }
}
export async function setCfg(gid: string, c: DcCfg) {
  await cmd(['SET', `dc:cfg:${gid}`, JSON.stringify(c)])
}
// src: 'bot' — снимок прислал работающий discord-bot/bot.py, 'lite' — сайт сам спросил Discord по токену
export async function saveGuilds(g: DcGuild[], src: 'bot' | 'lite' = 'bot') {
  await cmd(['SET', 'dc:guilds', JSON.stringify({ t: Date.now(), src, guilds: g })])
}
export type DcMember = { id: string; name: string; joined: number; created: number; bot?: boolean }
export async function saveMembers(gid: string, m: DcMember[]) {
  await cmd(['SET', `dc:mem:${gid}`, JSON.stringify(m.slice(0, 300))])
}
export async function getMembers(gid: string): Promise<DcMember[]> {
  const v = await cmd(['GET', `dc:mem:${gid}`])
  try { return v ? JSON.parse(v) : [] } catch { return [] }
}
export async function getGuilds(): Promise<{ t: number; src?: 'bot' | 'lite'; guilds: DcGuild[] }> {
  const v = await cmd(['GET', 'dc:guilds'])
  try { return v ? JSON.parse(v) : { t: 0, guilds: [] } } catch { return { t: 0, guilds: [] } }
}
export async function pushAction(a: DcAction) {
  await cmd(['LPUSH', 'dc:act', JSON.stringify(a)])
  await cmd(['LTRIM', 'dc:act', 0, 99])
}
export async function pullActions(guilds: string[]): Promise<DcAction[]> {
  const raw: string[] = (await cmd(['LRANGE', 'dc:act', 0, 99])) || []
  if (!raw.length) return []
  const all = raw.map((x) => JSON.parse(x) as DcAction)
  const mine = all.filter((a) => guilds.includes(a.guild))
  const rest = all.filter((a) => !guilds.includes(a.guild))
  await cmd(['DEL', 'dc:act'])
  for (const a of rest.reverse()) await cmd(['LPUSH', 'dc:act', JSON.stringify(a)])
  return mine.reverse()
}
export async function pendingCount(): Promise<number> {
  return ((await cmd(['LRANGE', 'dc:act', 0, 99])) || []).length
}
export async function addDcEvent(e: DcEvent) {
  await cmd(['LPUSH', 'dc:log', JSON.stringify(e)])
  await cmd(['LTRIM', 'dc:log', 0, 299])
}
export async function listDcEvents(n = 150): Promise<DcEvent[]> {
  return (((await cmd(['LRANGE', 'dc:log', 0, n - 1])) as string[]) || []).map((x) => JSON.parse(x))
}
export async function warnInc(gid: string, uid: string): Promise<number> {
  const k = `dc:w:${gid}:${uid}`
  const n = Number(await cmd(['INCR', k])) || 1
  await cmd(['EXPIRE', k, 30 * 86400])
  return n
}
export async function warnClear(gid: string, uid: string) {
  await cmd(['DEL', `dc:w:${gid}:${uid}`])
}

/** Объявление в Discord через вебхук канала (DISCORD_WEBHOOK_URL), без бота */
export async function announce(title: string, url: string, desc: string, image?: string) {
  const hook = process.env.DISCORD_WEBHOOK_URL
  if (!hook || !/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\//.test(hook)) return
  try {
    await fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'NELACOSTE WORK', embeds: [{ title: title.slice(0, 200), url, description: desc.slice(0, 500), color: 0xffffff, image: image ? { url: image } : undefined }] }),
    })
  } catch {
    /* не критично */
  }
}
