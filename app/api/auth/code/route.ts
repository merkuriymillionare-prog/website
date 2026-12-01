import { NextResponse } from 'next/server'
import { consumeLoginCode, dbOn, hit, recordLogin } from '@/lib/server/db'
import { cookieHeader, signSession } from '@/lib/server/session'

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
    const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
    if ((await hit(`logincode:${ip}`, 600)) > 8) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    const u = await consumeLoginCode(code)
    if (!u) return NextResponse.json({ ok: false, error: 'wrong' }, { status: 400 })
    await recordLogin(u, 'код')
    const res = NextResponse.json({ ok: true, user: u })
    res.headers.append('Set-Cookie', cookieHeader(signSession(u)))
    return res
  } catch {
    return NextResponse.json({ ok: false, error: 'error' }, { status: 500 })
  }
}
