import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { dbOn } from '@/lib/server/db'
import { addDcEvent, getCfg, pullActions, saveGuilds, saveMembers, warnClear, warnInc, type DcGuild } from '@/lib/server/discord'

// API для Discord-бота (discord-bot/bot.py). Доступ по ключу DISCORD_BOT_SECRET в заголовке Authorization: Bearer …
export const dynamic = 'force-dynamic'

function authed(req: Request) {
  const secret = process.env.DISCORD_BOT_SECRET || ''
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (secret.length < 16 || got.length !== secret.length) return false
  return timingSafeEqual(Buffer.from(got), Buffer.from(secret))
}
const sid = (v: unknown) => (/^\d{5,25}$/.test(String(v)) ? String(v) : '')

export async function POST(req: Request, ctx: { params: Promise<{ op: string }> }) {
  const { op } = await ctx.params
  if (!authed(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  if (!dbOn()) return NextResponse.json({ error: 'no_db' }, { status: 503 })
  const b = await req.json().catch(() => ({}))
  try {
    if (op === 'sync') {
      // бот присылает список серверов, каналов и ролей, а получает настройки и очередь команд
      const guilds: DcGuild[] = (Array.isArray(b.guilds) ? b.guilds : []).slice(0, 50).map((g: any) => ({
        id: sid(g.id),
        name: String(g.name || '').slice(0, 80),
        channels: (Array.isArray(g.channels) ? g.channels : []).slice(0, 300).map((c: any) => ({ id: sid(c.id), name: String(c.name || '').slice(0, 60) })).filter((c: any) => c.id),
        roles: (Array.isArray(g.roles) ? g.roles : []).slice(0, 200).map((c: any) => ({ id: sid(c.id), name: String(c.name || '').slice(0, 60) })).filter((c: any) => c.id),
        categories: (Array.isArray(g.categories) ? g.categories : []).slice(0, 60).map((c: any) => ({ id: sid(c.id), name: String(c.name || '').slice(0, 60) })).filter((c: any) => c.id),
        members: Number(g.members) || undefined,
      })).filter((g: DcGuild) => g.id)
      // лёгкий опрос (только ids) — одна команда в Redis; полный снимок раз в несколько минут
      const ids: string[] = guilds.length ? guilds.map((g) => g.id) : (Array.isArray(b.ids) ? b.ids.map(sid).filter(Boolean) : [])
      const cfg: Record<string, unknown> = {}
      if (guilds.length) {
        await saveGuilds(guilds)
        for (const g of (b.guilds as any[]).slice(0, 50)) {
          if (!sid(g.id) || !Array.isArray(g.memberList)) continue
          await saveMembers(sid(g.id), g.memberList.slice(0, 300).map((m: any) => ({ id: sid(m.id), name: String(m.name || '').slice(0, 60), joined: Number(m.joined) || 0, created: Number(m.created) || 0, bot: !!m.bot })).filter((m: any) => m.id))
        }
        for (const g of guilds) cfg[g.id] = await getCfg(g.id)
      }
      const actions = await pullActions(ids)
      return NextResponse.json({ ok: true, cfg, actions })
    }
    if (op === 'event') {
      for (const e of (Array.isArray(b.events) ? b.events : []).slice(0, 50))
        await addDcEvent({ t: Date.now(), guild: sid(e.guild), kind: String(e.kind || 'info').slice(0, 20), user: sid(e.user) || undefined, userName: String(e.userName || '').slice(0, 60) || undefined, text: String(e.text || '').slice(0, 300) })
      return NextResponse.json({ ok: true })
    }
    if (op === 'warn') {
      const g = sid(b.guild)
      const u = sid(b.user)
      if (!g || !u) return NextResponse.json({ error: 'bad' }, { status: 400 })
      if (b.clear) {
        await warnClear(g, u)
        return NextResponse.json({ ok: true, count: 0 })
      }
      return NextResponse.json({ ok: true, count: await warnInc(g, u) })
    }
    return NextResponse.json({ error: 'unknown' }, { status: 404 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
