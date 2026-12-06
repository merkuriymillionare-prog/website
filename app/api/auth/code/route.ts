import { NextResponse } from 'next/server'
import { consumeLoginCode, dbOn, hit } from '@/lib/server/db'
import { finishLogin } from '@/lib/server/login'
import { clientIp } from '@/lib/server/session'

// Вход по коду из бота: пользователь пишет боту /login, получает 6 цифр и вводит их на сайте.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  if (!dbOn()) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 503 })
  let code = ''
  try {
    code = String((await req.json()).code || '').replace(/\D/g, '')
  } catch {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 })
  }
  try {
    // защита от подбора: не больше 8 попыток за 10 минут с одного адреса
    const ip = clientIp(req)
    // защита от подбора: с одного адреса и (отдельно) по всему сайту сразу
    if ((await hit(`logincode:all`, 600)) > 400) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    if ((await hit(`logincode:${ip}`, 600)) > 8) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    const u = await consumeLoginCode(code)
    if (!u) return NextResponse.json({ ok: false, error: 'wrong' }, { status: 400 })
    const res = NextResponse.json({ ok: true, user: u })
    res.headers.append('Set-Cookie', await finishLogin(req, u, 'код'))
    return res
  } catch {
    return NextResponse.json({ ok: false, error: 'error' }, { status: 500 })
  }
}
