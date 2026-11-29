import { NextResponse } from 'next/server'
import { cookieHeader, signSession, verifyTelegramLogin } from '@/lib/server/session'

// Сюда Telegram возвращает браузер после нажатия «Войти через Telegram» (data-auth-url виджета).
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const url = new URL(req.url)
  const params: Record<string, string> = {}
  url.searchParams.forEach((v, k) => (params[k] = v))
  const user = verifyTelegramLogin(params)
  const home = new URL(user ? '/#account' : '/?login=fail#account', url.origin)
  const res = NextResponse.redirect(home)
  if (user) res.headers.append('Set-Cookie', cookieHeader(signSession(user)))
  return res
}
