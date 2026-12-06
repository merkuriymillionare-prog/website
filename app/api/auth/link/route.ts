import { consumeLoginCode, dbOn, hit } from '@/lib/server/db'
import { finishLogin } from '@/lib/server/login'
import { clientIp } from '@/lib/server/session'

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
    const ip = clientIp(req)
    if ((await hit(`loginlink:${ip}`, 600)) > 20) return go('/?login=error#account')
    const u = await consumeLoginCode(t)
    if (!u || t.length !== 24) return go('/?login=expired#account')
    return go('/#account', await finishLogin(req, u, 'кнопка'))
  } catch {
    return go('/?login=error#account')
  }
}
