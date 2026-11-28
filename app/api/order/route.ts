import { NextResponse } from 'next/server'
import { keyboard, tgCall } from '@/lib/server/telegram'

// Приём заявок из конструктора: отправляет текст заявки владельцу в Telegram через бота.
// Нужны переменные окружения: TG_BOT_TOKEN (токен от @BotFather) и TG_CHAT_ID (твой chat id или id группы).
export const dynamic = 'force-dynamic'

const hits = new Map<string, number[]>()

function limited(ip: string) {
  const now = Date.now()
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000)
  arr.push(now)
  hits.set(ip, arr)
  if (hits.size > 2000) hits.clear()
  return arr.length > 5 // не больше 5 заявок за 10 минут с одного адреса
}

export async function POST(req: Request) {
  const token = process.env.TG_BOT_TOKEN
  const chat = process.env.TG_CHAT_ID
  if (!token || !chat) return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 })

  let body: { text?: unknown; contact?: unknown; hp?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 })
  }
  if (body.hp) return NextResponse.json({ ok: true, id: '0000' }) // ловушка для ботов: тихо игнорируем

  const text = typeof body.text === 'string' ? body.text.trim() : ''
  const contact = typeof body.contact === 'string' ? body.contact.trim() : ''
  if (text.length < 20 || text.length > 3500 || contact.length < 3 || contact.length > 200) {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 })
  }

  const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
  if (limited(ip)) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })

  const id = Date.now().toString(36).slice(-4).toUpperCase() + Math.floor(Math.random() * 90 + 10)
  const message = `🆕 Новая заявка №${id}\n\n${text}`

  try {
    const ok = await tgCall('sendMessage', {
      chat_id: chat,
      text: message,
      disable_web_page_preview: true,
      reply_markup: keyboard(contact),
    })
    if (!ok) return NextResponse.json({ ok: false, error: 'telegram_failed' }, { status: 502 })
  } catch {
    return NextResponse.json({ ok: false, error: 'telegram_failed' }, { status: 502 })
  }
  return NextResponse.json({ ok: true, id })
}
