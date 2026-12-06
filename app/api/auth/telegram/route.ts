import { NextResponse } from 'next/server'
import { dbOn, hit } from '@/lib/server/db'
import { finishLogin } from '@/lib/server/login'
import { clientIp, verifyTelegramLogin } from '@/lib/server/session'

// Сюда Telegram возвращает браузер после нажатия «Войти через Telegram» (data-auth-url виджета).
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const url = new URL(req.url)
  const params: Record<string, string> = {}
  url.searchParams.forEach((v, k) => (params[k] = v))
  const user = dbOn() && (await hit(`tglogin:${clientIp(req)}`, 600)) <= 30 ? verifyTelegramLogin(params) : null
  const res = NextResponse.redirect(new URL(user ? '/#account' : '/?login=fail#account', url.origin))
  res.headers.set('Cache-Control', 'no-store')
  if (user) res.headers.append('Set-Cookie', await finishLogin(req, user, 'Telegram'))
  return res
}
