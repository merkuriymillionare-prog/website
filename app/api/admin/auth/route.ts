import { NextResponse, type NextRequest } from 'next/server'
import { COOKIE, adminConfigured, checkPassword, loginAllowed, loginFailed, loginOk, make2fa, makeToken, nonceOf, sameOrigin, twofaEnabled, verify2fa, verifyToken } from '@/lib/server/auth'
import { addLog, dbOn, hit } from '@/lib/server/db'
import { tgCall } from '@/lib/server/telegram'
import { storageMode } from '@/lib/server/storage'

export const dynamic = 'force-dynamic'

const ipOf = (req: NextRequest) => (req.headers.get('x-vercel-forwarded-for') ?? req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim()

// Статус: включена ли админка, вошёл ли пользователь, куда сохраняются данные
export async function GET(req: NextRequest) {
  return NextResponse.json({
    configured: adminConfigured(),
    twofa: twofaEnabled(),
    authed: verifyToken(req.cookies.get(COOKIE)?.value),
    mode: storageMode(),
  })
}

// Вход
export async function POST(req: NextRequest) {
  if (!adminConfigured()) return NextResponse.json({ error: 'Админка выключена: не задан ADMIN_PASSWORD.' }, { status: 503 })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'Отклонено.' }, { status: 403 })
  const ip = ipOf(req)
  // лимит попыток хранится в Redis (общий для всех серверов Vercel), а не в памяти одного инстанса
  if (dbOn() && (await hit(`admlogin:${ip}`, 600).catch(() => 0)) > 10) return NextResponse.json({ error: 'Слишком много попыток. Подожди 10 минут.' }, { status: 429 })
  if (!loginAllowed(ip)) return NextResponse.json({ error: 'Слишком много попыток. Подожди 10 минут.' }, { status: 429 })
  const body = (await req.json().catch(() => ({}))) as { password?: unknown; ticket?: unknown; code?: unknown }

  if (twofaEnabled() && typeof body.ticket === 'string') {
    // шаг 2: код из Telegram
    const ticket = body.ticket
    let tooMany = false
    if (dbOn()) tooMany = (await hit(`adm2fa:${nonceOf(ticket)}`, 300).catch(() => 0)) > 5
    if (tooMany || typeof body.code !== 'string' || !verify2fa(ticket, body.code.trim())) {
      loginFailed(ip)
      await addLog('admin', `Неверный код 2FA при входе в админку, IP ${ip}`)
      return NextResponse.json({ error: tooMany ? 'Слишком много попыток. Начни вход заново.' : 'Неверный или просроченный код.' }, { status: 401 })
    }
  } else {
    // шаг 1: пароль
    if (typeof body.password !== 'string' || !checkPassword(body.password)) {
      loginFailed(ip)
      await addLog('admin', `Неверный пароль админки, IP ${ip}`)
      return NextResponse.json({ error: 'Неверный пароль.' }, { status: 401 })
    }
    if (twofaEnabled()) {
      const { code, ticket } = make2fa()
      const sent = await tgCall('sendMessage', {
        chat_id: process.env.TG_CHAT_ID,
        text: `Код входа в админку: ${code}\nДействует 5 минут. Если это не ты, никому его не говори и смени ADMIN_PASSWORD.\nIP: ${ip}`,
      }).catch(() => null)
      if (!sent) return NextResponse.json({ error: 'Не удалось отправить код в Telegram. Проверь TG_BOT_TOKEN/TG_CHAT_ID или поставь ADMIN_2FA=off.' }, { status: 502 })
      return NextResponse.json({ need2fa: true, ticket })
    }
  }
  loginOk(ip)
  await addLog('admin', `Вход в админку, IP ${ip}`)
  const res = NextResponse.json({ ok: true })
  res.cookies.set(COOKIE, makeToken(), {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  })
  return res
}

// Выход
export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set(COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 })
  return res
}
