import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { addLog, dbOn } from '@/lib/server/db'
import { addDcEvent, getCfg, getGuilds, getMembers, listDcEvents, pendingCount, pushAction, sanitizeCfg, setCfg, type DcAction } from '@/lib/server/discord'
import { guard } from '@/lib/server/guard'
import { appInfo, applyAutomod, liteOn, liteSync, runLiteAction } from '@/lib/server/discordapi'
import { once } from '@/lib/server/db'

// Управление Discord-ботом из админки: настройки по серверам, команды модератору, журнал событий
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const bad = guard(req)
  if (bad) return bad
  if (!dbOn()) return NextResponse.json({ db: false })
  const gid = req.nextUrl.searchParams.get('guild') || ''
  let g = await getGuilds()
  // лёгкий режим: полного бота нет на связи, сайт сам спрашивает Discord по токену (не чаще раза в минуту)
  const lite = liteOn() && !(g.src === 'bot' && Date.now() - g.t < 600000)
  let liteErr = ''
  if (lite && ((await once('dc:lite:' + gid, 45)) || !g.guilds.length)) {
    const r = await liteSync(gid)
    if (!r.ok) liteErr = r.error || 'Не получилось подключиться к Discord.'
    else g = await getGuilds()
  }
  const app = liteOn() ? await appInfo() : null
  return NextResponse.json({
    lite: liteOn() ? { active: lite, error: liteErr, appId: app?.id || '', appName: app?.name || '', tokenBad: liteOn() && !app } : null,
    db: true,
    secret: (process.env.DISCORD_BOT_SECRET || '').length >= 16,
    webhook: !!process.env.DISCORD_WEBHOOK_URL,
    lastSeen: g.t,
    guilds: g.guilds,
    cfg: gid ? await getCfg(gid) : null,
    members: gid ? await getMembers(gid) : [],
    pending: await pendingCount(),
    log: await listDcEvents(150),
  })
}

export async function POST(req: NextRequest) {
  const bad = guard(req, true)
  if (bad) return bad
  if (!dbOn()) return NextResponse.json({ error: 'База не подключена.' }, { status: 503 })
  const b = (await req.json().catch(() => ({}))) as Record<string, any>
  const gid = String(b.guild || '')
  if (!/^\d{5,25}$/.test(gid)) return NextResponse.json({ error: 'Выбери сервер.' }, { status: 400 })
  if (b.a === 'cfg') {
    const cfg = sanitizeCfg(b.cfg)
    await setCfg(gid, cfg)
    await addLog('admin', `Discord: настройки сервера ${gid} сохранены`)
    const g = await getGuilds()
    if (liteOn() && !(g.src === 'bot' && Date.now() - g.t < 600000)) {
      const r = await applyAutomod(gid, cfg)
      return NextResponse.json({ ok: true, notes: r.notes, automodOk: r.ok })
    }
    return NextResponse.json({ ok: true })
  }
  if (b.a === 'act') {
    const kinds = ['ban', 'unban', 'kick', 'timeout', 'untimeout', 'purge', 'say', 'warn', 'slowmode', 'lock', 'unlock', 'role_add', 'role_remove', 'resetwarn', 'panel', 'ticket_panel']
    if (!kinds.includes(b.kind)) return NextResponse.json({ error: 'Неизвестная команда.' }, { status: 400 })
    const user = /^\d{5,25}$/.test(String(b.user)) ? String(b.user) : undefined
    const channel = /^\d{5,25}$/.test(String(b.channel)) ? String(b.channel) : undefined
    if (['ban', 'unban', 'kick', 'timeout', 'untimeout', 'warn', 'role_add', 'role_remove', 'resetwarn'].includes(b.kind) && !user) return NextResponse.json({ error: 'Нужен ID пользователя (ПКМ по нему в Discord → Копировать ID).' }, { status: 400 })
    const role = /^\d{5,25}$/.test(String(b.role)) ? String(b.role) : undefined
    if (['role_add', 'role_remove'].includes(b.kind) && !role) return NextResponse.json({ error: 'Выбери роль.' }, { status: 400 })
    const roles = (Array.isArray(b.roles) ? b.roles.map(String).filter((x: string) => /^\d{5,25}$/.test(x)) : []).slice(0, 25)
    if (b.kind === 'panel' && !roles.length) return NextResponse.json({ error: 'Выбери хотя бы одну роль для кнопок.' }, { status: 400 })
    if (['purge', 'say', 'slowmode', 'lock', 'unlock', 'panel', 'ticket_panel'].includes(b.kind) && !channel) return NextResponse.json({ error: 'Выбери канал.' }, { status: 400 })
    const a: DcAction = {
      id: randomBytes(5).toString('hex'),
      guild: gid,
      kind: b.kind,
      user,
      channel,
      role,
      roles,
      minutes: Math.min(40320, Math.max(1, Math.round(Number(b.minutes)) || 10)),
      count: b.kind === 'slowmode' ? Math.min(21600, Math.max(0, Math.round(Number(b.count)) || 0)) : Math.min(100, Math.max(1, Math.round(Number(b.count)) || 10)),
      reason: String(b.reason || '').slice(0, 200),
      text: String(b.text || '').slice(0, 1800),
      createdAt: Date.now(),
    }
    const g = await getGuilds()
    if (liteOn() && !(g.src === 'bot' && Date.now() - g.t < 600000)) {
      const err = await runLiteAction(a)
      if (err) return NextResponse.json({ error: err }, { status: 400 })
      await addLog('admin', `Discord: ${a.kind}${user ? ' ' + user : ''} выполнено`)
      await addDcEvent({ t: Date.now(), guild: gid, kind: a.kind, user, text: `${a.reason || ''} (из админки)`.trim() })
      return NextResponse.json({ ok: true, done: true })
    }
    await pushAction(a)
    await addLog('admin', `Discord: команда ${a.kind}${user ? ' ' + user : ''} поставлена в очередь`)
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Неизвестное действие.' }, { status: 400 })
}
