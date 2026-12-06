import { NextResponse } from 'next/server'
import { cmd, dbOn, hit } from '@/lib/server/db'
import { tgCall } from '@/lib/server/telegram'
import { checkLogin, createChallenge, getCred, verifyPassword } from '@/lib/server/pass'
import { clientIp, deviceName } from '@/lib/server/session'
import { sameOrigin } from '@/lib/server/auth'

// Вход по паролю: после верного пароля бот пишет в Telegram «Это вы?», сайт ждёт ответа (poll).
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }
const BAD = { error: 'Неверный логин или пароль.' }

export async function POST(req: Request) {
  if (!dbOn()) return NextResponse.json({ error: 'Вход пока недоступен.' }, { status: 503, headers: H })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403, headers: H })
  const ip = clientIp(req)
  if ((await hit(`plogin:ip:${ip}`, 900)) > 15) return NextResponse.json({ error: 'Слишком много попыток. Подожди 15 минут.' }, { status: 429, headers: H })
  const b = await req.json().catch(() => ({}))
  const login = checkLogin(b.login)
  const pw = String(b.password || '').slice(0, 128)
  if (!login || !pw) return NextResponse.json(BAD, { status: 401, headers: H })
  const cred = await getCred(login)
  // после 5 неверных паролей на один логин он блокируется на 15 минут (даже если пароль потом введут верный)
  const fails = Number((await cmd(['GET', `hit:pfail:${login}`])) || 0)
  if (fails >= 5) return NextResponse.json({ error: 'Логин временно заблокирован из-за неверных паролей. Попробуй через 15 минут.' }, { status: 429, headers: H })
  const ok = await verifyPassword(pw, cred?.hash || null)
  if (!ok || !cred) {
    const n = await hit(`pfail:${login}`, 900)
    if (cred && n === 5) await tgCall('sendMessage', { chat_id: cred.uid, text: '⚠️ Кто-то пять раз ввёл неверный пароль к вашему аккаунту на сайте. Логин заблокирован на 15 минут. Если это были не вы — смените пароль: /resetpass' }).catch(() => {})
    return NextResponse.json(BAD, { status: 401, headers: H })
  }
  const ua = req.headers.get('user-agent') || ''
  const place = [decodeURIComponentSafe(req.headers.get('x-vercel-ip-city') || ''), req.headers.get('x-vercel-ip-country') || ''].filter(Boolean).join(', ')
  const id = await createChallenge({ uid: cred.uid, name: login })
  const sent = await tgCall('sendMessage', {
    chat_id: cred.uid,
    text: `🔐 Вход на сайт по паролю\nЛогин: ${login}\nУстройство: ${deviceName(ua)}${place ? ' · ' + place : ''}\n\nЭто вы?`,
    reply_markup: { inline_keyboard: [[{ text: '✅ Это я', callback_data: `lg:ok:${id}` }, { text: '❌ Не я', callback_data: `lg:no:${id}` }]] },
  }).catch(() => null)
  if (!sent) return NextResponse.json({ error: 'Бот не смог написать тебе. Открой бота и нажми Start, потом повтори.' }, { status: 502, headers: H })
  return NextResponse.json({ ok: true, id }, { headers: H })
}
function decodeURIComponentSafe(s: string) {
  try { return decodeURIComponent(s) } catch { return s }
}
