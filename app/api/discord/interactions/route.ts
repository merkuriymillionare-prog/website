import { NextResponse, after } from 'next/server'
import { dbOn } from '@/lib/server/db'
import { getCfg } from '@/lib/server/discord'
import { appInfo, dapi, liteOn, verifyInteraction } from '@/lib/server/discordapi'

// Сюда Discord присылает нажатия на кнопки (панели ролей и тикеты) в лёгком режиме.
// В Developer Portal → General Information → Interactions Endpoint URL вставь: https://твой-сайт/api/discord/interactions
export const dynamic = 'force-dynamic'

const P = { VIEW: BigInt(1) << BigInt(10), SEND: BigInt(1) << BigInt(11), HIST: BigInt(1) << BigInt(16), FILES: BigInt(1) << BigInt(15), MANAGE_CH: BigInt(1) << BigInt(4), ADMIN: BigInt(8) }
// роли с такими правами кнопкой выдавать нельзя
const DANGER = [BigInt(8), BigInt(1) << BigInt(5), BigInt(1) << BigInt(28), BigInt(1) << BigInt(4), BigInt(1) << BigInt(1), BigInt(1) << BigInt(2), BigInt(1) << BigInt(13), BigInt(1) << BigInt(17), BigInt(1) << BigInt(40)]

const say = (content: string) => NextResponse.json({ type: 4, data: { content, flags: 64 } })

export async function POST(req: Request) {
  const raw = await req.text()
  if (!liteOn() || !(await verifyInteraction(raw, req.headers.get('x-signature-ed25519') || '', req.headers.get('x-signature-timestamp') || ''))) {
    return new NextResponse('bad signature', { status: 401 })
  }
  const i = JSON.parse(raw)
  if (i.type === 1) return NextResponse.json({ type: 1 }) // PING при сохранении адреса в Developer Portal
  if (i.type !== 3 || !i.guild_id || !i.member?.user) return say('Не поддерживается.')
  const gid = String(i.guild_id)
  const uid = String(i.member.user.id)
  const cid = String(i.data?.custom_id || '')
  try {
    if (cid.startsWith('rr:')) {
      const role = cid.slice(3)
      if (!/^\d{5,25}$/.test(role)) return say('Ошибка кнопки.')
      const roles = await dapi('GET', `/guilds/${gid}/roles`)
      const r = roles.ok ? (roles.json as any[]).find((x) => String(x.id) === role) : null
      if (!r) return say('Такой роли больше нет.')
      if (r.managed || DANGER.some((d) => (BigInt(r.permissions) & d) !== BigInt(0))) return say('Эту роль выдать кнопкой нельзя.')
      const has = (i.member.roles as string[]).includes(role)
      const res = await dapi(has ? 'DELETE' : 'PUT', `/guilds/${gid}/members/${uid}/roles/${role}`, undefined, 'Панель ролей')
      if (!res.ok) return say('Не получилось: роль выше роли бота. Подними роль бота в настройках сервера.')
      return say(has ? `Роль **${r.name}** убрана.` : `Роль **${r.name}** выдана.`)
    }
    if (cid === 'tk:open') {
      if (!dbOn()) return say('Тикеты недоступны.')
      const c = (await getCfg(gid)).ticket
      if (!c.on) return say('Тикеты выключены.')
      const chans = await dapi('GET', `/guilds/${gid}/channels`)
      const mine = chans.ok ? (chans.json as any[]).find((x) => x.topic === `ticket:${uid}`) : null
      if (mine) return say(`У тебя уже есть обращение: <#${mine.id}>`)
      const app = await appInfo()
      const user = String(P.VIEW | P.SEND | P.HIST | P.FILES)
      const overwrites: any[] = [
        { id: gid, type: 0, allow: '0', deny: String(P.VIEW) },
        { id: uid, type: 1, allow: user, deny: '0' },
        { id: app?.id, type: 1, allow: String(P.VIEW | P.SEND | P.MANAGE_CH), deny: '0' },
      ]
      if (c.role) overwrites.push({ id: c.role, type: 0, allow: String(P.VIEW | P.SEND | P.HIST), deny: '0' })
      const name = `ticket-${String(i.member.user.username || uid).toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 30) || uid}`
      const ch = await dapi('POST', `/guilds/${gid}/channels`, { name, type: 0, topic: `ticket:${uid}`, ...(c.category ? { parent_id: c.category } : {}), permission_overwrites: overwrites })
      if (!ch.ok) return say('Не получилось создать канал: боту нужно право «Manage Channels».')
      await dapi('POST', `/channels/${ch.json.id}/messages`, {
        content: `<@${uid}>${c.role ? ` <@&${c.role}>` : ''}\nОпиши проблему, скоро ответим.`,
        allowed_mentions: { users: [uid], roles: c.role ? [c.role] : [] },
        components: [{ type: 1, components: [{ type: 2, style: 4, label: 'Закрыть обращение', emoji: { name: '🔒' }, custom_id: 'tk:close' }] }],
      })
      return say(`Обращение создано: <#${ch.json.id}>`)
    }
    if (cid === 'tk:close') {
      const chId = String(i.channel_id || i.channel?.id)
      const ch = await dapi('GET', `/channels/${chId}`)
      const perms = BigInt(i.member.permissions || '0')
      const owner = ch.ok && ch.json.topic === `ticket:${uid}`
      const isTicket = ch.ok && String(ch.json.topic || '').startsWith('ticket:')
      if (!isTicket) return say('Это не канал обращения.')
      if (!owner && (perms & (P.MANAGE_CH | P.ADMIN)) === BigInt(0)) return say('Закрыть может автор обращения или модератор.')
      after(async () => {
        await new Promise((ok) => setTimeout(ok, 5000))
        await dapi('DELETE', `/channels/${chId}`, undefined, 'Тикет закрыт')
      })
      return NextResponse.json({ type: 4, data: { content: 'Обращение закрыто, канал удалится через 5 секунд.' } })
    }
  } catch {
    return say('Что-то пошло не так, попробуй ещё раз.')
  }
  return say('Неизвестная кнопка.')
}
