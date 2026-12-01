import { consumeLoginCode, dbOn, hit, recordLogin } from '@/lib/server/db'
import { cookieHeader, signSession } from '@/lib/server/session'

// Вход одной кнопкой: бот на /login присылает ссылку «Войти на сайт». Токен одноразовый, 5 минут.
export const dynamic = 'force-dynamic'

const go = (to: string, cookie?: string) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  if (cookie) h.append('Set-Cookie', cookie)
  return new Response(null, { status: 302, headers: h })
}

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') || ''
  if (!dbOn()) return go('/?login=error#account')
  try {
    const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
    if ((await hit(`loginlink:${ip}`, 600)) > 20) return go('/?login=error#account')
    const u = await consumeLoginCode(t)
    if (!u || t.length !== 24) return go('/?login=expired#account')
    await recordLogin(u, 'кнопка')
    return go('/#account', cookieHeader(signSession(u)))
  } catch {
    return go('/?login=error#account')
  }
}
