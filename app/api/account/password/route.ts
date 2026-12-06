import { NextResponse } from 'next/server'
import { cmd, dbOn, hit } from '@/lib/server/db'
import { checkLogin, getCred, hashPassword, loginOf, setCred, verifyPassword, weakPassword } from '@/lib/server/pass'
import { endAllSessions, readSession } from '@/lib/server/session'
import { sameOrigin } from '@/lib/server/auth'

// Из кабинета: создать логин и пароль (если ещё нет) или сменить пароль (нужен текущий).
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ error: 'auth' }, { status: 401, headers: H })
  return NextResponse.json({ login: await loginOf(u.id), canSet: /^\d+$/.test(u.id) }, { headers: H })
}

export async function POST(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ error: 'auth' }, { status: 401, headers: H })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403, headers: H })
  if (!/^\d+$/.test(u.id)) return NextResponse.json({ error: 'Пароль можно создать только для аккаунта Telegram: подтверждение приходит в бота.' }, { status: 400, headers: H })
  if ((await hit(`pset:${u.id}`, 900)) > 8) return NextResponse.json({ error: 'Слишком много попыток.' }, { status: 429, headers: H })
  const b = await req.json().catch(() => ({}))
  const pw = String(b.password || '')
  const cur = await loginOf(u.id)
  if (cur) {
    const c = await getCred(cur)
    if (!(await verifyPassword(String(b.current || ''), c?.hash || null))) return NextResponse.json({ error: 'Текущий пароль неверный.' }, { status: 403, headers: H })
    const weak = weakPassword(pw, cur)
    if (weak) return NextResponse.json({ error: weak }, { status: 400, headers: H })
    await setCred(u.id, cur, await hashPassword(pw))
    await cmd(['DEL', `hit:pfail:${cur}`])
    await endAllSessions(u.id, u.sid)
    return NextResponse.json({ ok: true, login: cur }, { headers: H })
  }
  const login = checkLogin(b.login)
  if (!login) return NextResponse.json({ error: 'Логин: 3–24 символа, латиница, цифры и _.' }, { status: 400, headers: H })
  const weak = weakPassword(pw, login)
  if (weak) return NextResponse.json({ error: weak }, { status: 400, headers: H })
  if (await getCred(login)) return NextResponse.json({ error: 'Этот логин занят.' }, { status: 409, headers: H })
  await setCred(u.id, login, await hashPassword(pw))
  return NextResponse.json({ ok: true, login }, { headers: H })
}
