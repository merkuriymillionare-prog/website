import { NextResponse } from 'next/server'
import { cmd, dbOn, hit } from '@/lib/server/db'
import { hashPassword, loginOf, resetExists, setCred, takeReset, weakPassword } from '@/lib/server/pass'
import { clientIp, endAllSessions } from '@/lib/server/session'
import { tgCall } from '@/lib/server/telegram'
import { sameOrigin } from '@/lib/server/auth'

// Сброс пароля по одноразовой ссылке из бота (/resetpass). После смены все устройства отключаются.
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') || ''
  return NextResponse.json({ ok: dbOn() && (await resetExists(t)) }, { headers: H })
}

export async function POST(req: Request) {
  if (!dbOn()) return NextResponse.json({ error: 'Недоступно.' }, { status: 503, headers: H })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403, headers: H })
  if ((await hit(`reset:${clientIp(req)}`, 900)) > 10) return NextResponse.json({ error: 'Слишком много попыток.' }, { status: 429, headers: H })
  const b = await req.json().catch(() => ({}))
  const pw = String(b.password || '')
  const t = String(b.token || '')
  if (!(await resetExists(t))) return NextResponse.json({ error: 'Ссылка устарела. Получи новую в боте: /resetpass' }, { status: 410, headers: H })
  const login = (await loginOf(await cmd(['GET', `rst:${t}`]))) || ''
  const weak = weakPassword(pw, login)
  if (weak) return NextResponse.json({ error: weak }, { status: 400, headers: H })
  const uid = await takeReset(t)
  if (!uid || !login) return NextResponse.json({ error: 'Ссылка устарела.' }, { status: 410, headers: H })
  await setCred(uid, login, await hashPassword(pw))
  await cmd(['DEL', `hit:pfail:${login}`])
  await endAllSessions(uid)
  await tgCall('sendMessage', { chat_id: uid, text: '🔑 Пароль от сайта изменён, все устройства отключены. Если это были не вы — напишите мастеру.' }).catch(() => {})
  return NextResponse.json({ ok: true, login }, { headers: H })
}
