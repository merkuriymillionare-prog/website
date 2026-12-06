import { createPublicKey, verify } from 'node:crypto'
import { getCfg, getGuilds, saveGuilds, saveMembers, type DcAction, type DcCfg, type DcGuild, type DcMember } from '@/lib/server/discord'

// «Лёгкий режим»: управление Discord прямо с сайта по токену бота (DISCORD_BOT_TOKEN на Vercel), без отдельного сервера.
// Всё, что можно сделать через REST API Discord: баны/кики/мьюты, роли, панели с кнопками, тикеты, очистка, каналы
// и встроенный AutoMod Discord (ссылки, слова, инвайты, спам, массовые @). Правила, которым нужно постоянное
// соединение (картинки, файлы, капс, повторы, автоответы, приветствия, антирейд), работают только в полном боте.

const API = process.env.DISCORD_API_BASE || 'https://discord.com/api/v10'
const token = () => process.env.DISCORD_BOT_TOKEN || ''
export const liteOn = () => token().length > 30

type R = { ok: boolean; status: number; json: any }
export async function dapi(method: string, path: string, body?: unknown, reason?: string): Promise<R> {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(API + path, {
      method,
      headers: { Authorization: `Bot ${token()}`, 'Content-Type': 'application/json', ...(reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason).slice(0, 400) } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (r.status === 429 && i === 0) {
      const j = await r.json().catch(() => ({}))
      await new Promise((ok) => setTimeout(ok, Math.min(2500, (Number(j.retry_after) || 1) * 1000)))
      continue
    }
    const text = await r.text()
    let json: any = null
    try { json = text ? JSON.parse(text) : null } catch { /* пусто */ }
    return { ok: r.ok, status: r.status, json }
  }
  return { ok: false, status: 429, json: null }
}
const why = (r: R) =>
  r.json?.message ? `${r.json.message}${r.status === 403 ? ' (у бота не хватает прав или его роль ниже нужной)' : ''}` : `ошибка ${r.status}`

let appCache: { id: string; key: string; name: string } | null = null
export async function appInfo() {
  if (appCache) return appCache
  const r = await dapi('GET', '/oauth2/applications/@me')
  if (!r.ok) return null
  appCache = { id: String(r.json.id), key: String(process.env.DISCORD_PUBLIC_KEY || r.json.verify_key || ''), name: String(r.json.name || '') }
  return appCache
}

/** Проверка подписи запроса от Discord (Interactions Endpoint) */
export async function verifyInteraction(raw: string, sig: string, ts: string): Promise<boolean> {
  const app = await appInfo()
  if (!app?.key || !/^[0-9a-f]{128}$/i.test(sig)) return false
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(app.key, 'hex')]), format: 'der', type: 'spki' })
    return verify(null, Buffer.from(ts + raw), key, Buffer.from(sig, 'hex'))
  } catch {
    return false
  }
}

/** Серверы, каналы, роли и (для выбранного сервера) участники — прямо из Discord */
export async function liteSync(selected?: string): Promise<{ ok: boolean; error?: string }> {
  const gs = await dapi('GET', '/users/@me/guilds?with_counts=true')
  if (!gs.ok) return { ok: false, error: gs.status === 401 ? 'Токен бота неверный.' : why(gs) }
  const out: DcGuild[] = []
  for (const g of (gs.json as any[]).slice(0, 10)) {
    const [ch, ro] = await Promise.all([dapi('GET', `/guilds/${g.id}/channels`), dapi('GET', `/guilds/${g.id}/roles`)])
    out.push({
      id: String(g.id),
      name: String(g.name).slice(0, 80),
      members: g.approximate_member_count,
      channels: ch.ok ? (ch.json as any[]).filter((c) => c.type === 0 || c.type === 5).map((c) => ({ id: String(c.id), name: String(c.name).slice(0, 60) })) : [],
      categories: ch.ok ? (ch.json as any[]).filter((c) => c.type === 4).map((c) => ({ id: String(c.id), name: String(c.name).slice(0, 60) })) : [],
      roles: ro.ok ? (ro.json as any[]).filter((r) => r.id !== g.id && !r.managed).sort((a, b) => b.position - a.position).map((r) => ({ id: String(r.id), name: String(r.name).slice(0, 60) })) : [],
    })
  }
  await saveGuilds(out, 'lite')
  if (selected && out.some((g) => g.id === selected)) {
    const m = await dapi('GET', `/guilds/${selected}/members?limit=1000`)
    if (m.ok) {
      const snow = (id: string) => Number(BigInt(id) / BigInt(4194304) + BigInt(1420070400000))
      const list: DcMember[] = (m.json as any[])
        .filter((x) => x.user)
        .map((x) => ({ id: String(x.user.id), name: String(x.user.global_name || x.user.username).slice(0, 60), joined: Date.parse(x.joined_at) || 0, created: snow(x.user.id), bot: !!x.user.bot }))
        .sort((a, b) => b.joined - a.joined)
      await saveMembers(selected, list)
    }
  }
  return { ok: true }
}

const LOCK = BigInt(2048) // SEND_MESSAGES

/** Выполняет команду из админки сразу, без очереди. Возвращает текст ошибки или null. */
export async function runLiteAction(a: DcAction): Promise<string | null> {
  const g = a.guild
  const reason = a.reason || 'Через админку сайта'
  let r: R | null = null
  switch (a.kind) {
    case 'ban': r = await dapi('PUT', `/guilds/${g}/bans/${a.user}`, {}, reason); break
    case 'unban': r = await dapi('DELETE', `/guilds/${g}/bans/${a.user}`, undefined, reason); break
    case 'kick': r = await dapi('DELETE', `/guilds/${g}/members/${a.user}`, undefined, reason); break
    case 'timeout': r = await dapi('PATCH', `/guilds/${g}/members/${a.user}`, { communication_disabled_until: new Date(Date.now() + (a.minutes || 10) * 60000).toISOString() }, reason); break
    case 'untimeout': r = await dapi('PATCH', `/guilds/${g}/members/${a.user}`, { communication_disabled_until: null }, reason); break
    case 'role_add': r = await dapi('PUT', `/guilds/${g}/members/${a.user}/roles/${a.role}`, undefined, reason); break
    case 'role_remove': r = await dapi('DELETE', `/guilds/${g}/members/${a.user}/roles/${a.role}`, undefined, reason); break
    case 'say': r = await dapi('POST', `/channels/${a.channel}/messages`, { content: a.text, allowed_mentions: { parse: [] } }); break
    case 'slowmode': r = await dapi('PATCH', `/channels/${a.channel}`, { rate_limit_per_user: a.count || 0 }, reason); break
    case 'lock':
    case 'unlock': {
      const ch = await dapi('GET', `/channels/${a.channel}`)
      if (!ch.ok) return why(ch)
      const ow = (ch.json.permission_overwrites as any[] | undefined)?.find((o) => o.id === g && o.type === 0)
      let allow = BigInt(ow?.allow || 0)
      let deny = BigInt(ow?.deny || 0)
      if (a.kind === 'lock') { deny |= LOCK; allow &= ~LOCK } else { deny &= ~LOCK }
      r = await dapi('PUT', `/channels/${a.channel}/permissions/${g}`, { type: 0, allow: allow.toString(), deny: deny.toString() }, reason)
      break
    }
    case 'purge': {
      const msgs = await dapi('GET', `/channels/${a.channel}/messages?limit=${Math.min(100, a.count || 10)}`)
      if (!msgs.ok) return why(msgs)
      const old = Date.now() - 13.5 * 86400000 // Discord не удаляет пачкой сообщения старше 14 дней
      const ids = (msgs.json as any[]).filter((m) => Date.parse(m.timestamp) > old).map((m) => m.id)
      if (!ids.length) return 'Нет сообщений для удаления (старше 14 дней Discord не даёт чистить пачкой).'
      r = ids.length === 1 ? await dapi('DELETE', `/channels/${a.channel}/messages/${ids[0]}`) : await dapi('POST', `/channels/${a.channel}/messages/bulk-delete`, { messages: ids }, reason)
      break
    }
    case 'panel': {
      const roles = await dapi('GET', `/guilds/${g}/roles`)
      const names = new Map<string, string>(roles.ok ? (roles.json as any[]).map((x) => [String(x.id), String(x.name)]) : [])
      const buttons = (a.roles || []).slice(0, 25).filter((id) => names.has(id)).map((id) => ({ type: 2, style: 2, label: names.get(id)!.slice(0, 80), custom_id: `rr:${id}` }))
      if (!buttons.length) return 'Не нашёл выбранные роли на сервере.'
      const rows = []
      for (let i = 0; i < buttons.length; i += 5) rows.push({ type: 1, components: buttons.slice(i, i + 5) })
      r = await dapi('POST', `/channels/${a.channel}/messages`, { embeds: [{ title: (a.reason || 'Выбери роль').slice(0, 250), description: (a.text || 'Нажми кнопку, чтобы получить роль. Нажми ещё раз, чтобы убрать.').slice(0, 2000), color: 0x2b2d31 }], components: rows })
      break
    }
    case 'ticket_panel':
      r = await dapi('POST', `/channels/${a.channel}/messages`, {
        embeds: [{ title: 'Поддержка', description: (a.text || 'Нужна помощь? Нажми кнопку, и мы откроем приватный канал.').slice(0, 2000), color: 0x2b2d31 }],
        components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Создать обращение', emoji: { name: '🎫' }, custom_id: 'tk:open' }] }],
      })
      break
    case 'warn':
    case 'resetwarn':
      return 'Счётчик предупреждений работает только в полном боте. Используй «Мьют» вместо предупреждения.'
  }
  return r && !r.ok ? why(r) : null
}

// ---- встроенный AutoMod Discord ----
const wild = (d: string) => `*${d.replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 55)}*`

/** Переносит правила сайта в AutoMod Discord. Возвращает пояснения и ошибки. */
export async function applyAutomod(gid: string, c: DcCfg): Promise<{ ok: boolean; notes: string[] }> {
  const notes: string[] = []
  const guild = (await getGuilds()).guilds.find((x) => x.id === gid)
  const allCh = (guild?.channels || []).map((x) => x.id)
  const unsupported = (['images', 'files', 'caps', 'dupes', 'emoji'] as const).filter((k) => c.rules[k].on)
  if (unsupported.length) notes.push(`Правила «${unsupported.join(', ')}» в лёгком режиме не работают (Discord AutoMod их не умеет): для них нужен полный бот.`)

  const common = (r: { all: boolean; channels: string[]; roles: string[]; action: 'delete' | 'warn' }, trigger: number) => {
    const actions: any[] = [{ type: 1, metadata: { custom_message: 'Сообщение заблокировано правилами сервера.' } }]
    if (c.logChannel) actions.push({ type: 2, metadata: { channel_id: c.logChannel } })
    if (r.action === 'warn' && (trigger === 1 || trigger === 5)) actions.push({ type: 3, metadata: { duration_seconds: Math.min(2419200, c.timeoutMin * 60) } })
    const roles = [...new Set([...r.roles, ...c.exemptRoles])]
    if (roles.length > 20) notes.push('Больше 20 ролей-исключений: Discord принимает только 20.')
    let channels = r.all ? [] : allCh.filter((x) => !r.channels.includes(x))
    if (channels.length > 50) { notes.push('Для правила исключено больше 50 каналов, Discord принимает 50: лишние пропущены.'); channels = channels.slice(0, 50) }
    return { event_type: 1, trigger_type: trigger, actions, enabled: true, exempt_roles: roles.slice(0, 20), exempt_channels: channels }
  }
  const want: Array<{ name: string; body: any }> = []
  const R = c.rules
  if (R.links.on) want.push({ name: 'NW: ссылки', body: { ...common(R.links, 1), trigger_metadata: { regex_patterns: ['https?://\\S+', '\\bwww\\.\\S+'], allow_list: R.links.allow.slice(0, 100).map(wild) } } })
  if (R.invites.on) want.push({ name: 'NW: инвайты', body: { ...common(R.invites, 1), trigger_metadata: { regex_patterns: ['discord(?:app)?\\.com/invite/\\S+', '(?:discord|dsc)\\.gg/\\S+'] } } })
  if (R.badlinks.on && R.badlinks.list.length) want.push({ name: 'NW: опасные сайты', body: { ...common(R.badlinks, 1), trigger_metadata: { keyword_filter: R.badlinks.list.slice(0, 1000).map(wild) } } })
  if (R.words.on && R.words.list.length) want.push({ name: 'NW: слова', body: { ...common(R.words, 1), trigger_metadata: { keyword_filter: R.words.list.slice(0, 1000).map((w) => w.slice(0, 60)) } } })
  if (R.mentions.on) want.push({ name: 'NW: массовые упоминания', body: { ...common(R.mentions, 5), trigger_metadata: { mention_total_limit: Math.min(50, Math.max(1, R.mentions.max)), mention_raid_protection_enabled: true } } })
  if (R.spam.on) want.push({ name: 'NW: спам', body: { ...common(R.spam, 3), trigger_metadata: {} } })

  const list = await dapi('GET', `/guilds/${gid}/auto-moderation/rules`)
  if (!list.ok) return { ok: false, notes: [`AutoMod: ${why(list)}. Боту нужно право «Manage Server».`, ...notes] }
  const mine: any[] = (list.json as any[]).filter((x) => String(x.name).startsWith('NW:'))
  let ok = true
  for (const w of want) {
    const ex = mine.find((x) => x.name === w.name)
    const body = { name: w.name, ...w.body }
    if (ex) {
      const { trigger_type, event_type, ...patch } = body // эти поля менять нельзя
      void trigger_type; void event_type
      const r = await dapi('PATCH', `/guilds/${gid}/auto-moderation/rules/${ex.id}`, patch)
      if (!r.ok) { ok = false; notes.push(`${w.name}: ${why(r)}`) }
    } else {
      const r = await dapi('POST', `/guilds/${gid}/auto-moderation/rules`, body)
      if (!r.ok) { ok = false; notes.push(`${w.name}: ${why(r)}`) }
    }
  }
  for (const ex of mine) if (!want.some((w) => w.name === ex.name)) await dapi('DELETE', `/guilds/${gid}/auto-moderation/rules/${ex.id}`)
  if (ok) notes.unshift(`AutoMod Discord обновлён: правил включено ${want.length}.`)
  return { ok, notes }
}

export async function ticketCfg(gid: string) {
  return (await getCfg(gid)).ticket
}
