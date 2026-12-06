import { NextResponse } from 'next/server'
import { dbOn, hit } from '@/lib/server/db'
import { checkLogin, createPending, getCred, hashPassword, weakPassword } from '@/lib/server/pass'
import { clientIp } from '@/lib/server/session'
import { sameOrigin } from '@/lib/server/auth'

// Регистрация: логин + пароль. Аккаунт появится только после того, как владелец нажмёт Start в Telegram-боте.
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  if (!dbOn()) return NextResponse.json({ error: 'Вход пока недоступен.' }, { status: 503, headers: H })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403, headers: H })
  const bot = process.env.TG_BOT_USERNAME
  if (!bot) return NextResponse.json({ error: 'Бот ещё не подключён.' }, { status: 503, headers: H })
  if ((await hit(`reg:${clientIp(req)}`, 900)) > 6) return NextResponse.json({ error: 'Слишком много попыток. Подожди 15 минут.' }, { status: 429, headers: H })
  const b = await req.json().catch(() => ({}))
  const login = checkLogin(b.login)
  if (!login) return NextResponse.json({ error: 'Логин: 3–24 символа, латиница, цифры и _.' }, { status: 400, headers: H })
  const pw = String(b.password || '')
  const weak = weakPassword(pw, login)
  if (weak) return NextResponse.json({ error: weak }, { status: 400, headers: H })
  if (await getCred(login)) return NextResponse.json({ error: 'Этот логин занят.' }, { status: 409, headers: H })
  const id = await createPending({ login, hash: await hashPassword(pw) })
  return NextResponse.json({ ok: true, id, link: `https://t.me/${bot}?start=reg_${id}` }, { headers: H })
}
