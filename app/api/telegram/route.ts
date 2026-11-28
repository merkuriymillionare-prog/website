import { NextResponse } from 'next/server'
import { STATUS, keyboard, tgCall } from '@/lib/server/telegram'

// Webhook бота: нажатия кнопок статуса под заявкой («В работе», «Оплачено», «Готово», «Отклонено»).
// Статус хранится прямо в тексте сообщения, база данных не нужна.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const secret = process.env.TG_WEBHOOK_SECRET
  if (secret && req.headers.get('x-telegram-bot-api-secret-token') !== secret) {
    return NextResponse.json({ ok: false }, { status: 403 })
  }
  if (!process.env.TG_BOT_TOKEN || !process.env.TG_CHAT_ID) return NextResponse.json({ ok: false }, { status: 503 })

  let upd: any
  try {
    upd = await req.json()
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  const cb = upd?.callback_query
  if (!cb) return NextResponse.json({ ok: true })

  // Принимаем нажатия только из твоего чата
  const chatId = String(cb.message?.chat?.id ?? '')
  if (chatId !== String(process.env.TG_CHAT_ID)) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нет доступа' })
    return NextResponse.json({ ok: true })
  }

  const code = String(cb.data || '').replace('st:', '')
  const label = STATUS[code]
  const text: string = cb.message?.text || ''
  const idm = text.match(/№([A-Z0-9]+)/)
  if (!label || !idm) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    return NextResponse.json({ ok: true })
  }

  const lines = text.split('\n')
  lines[0] = `${label} · заявка №${idm[1]}`
  const contact = (text.match(/Контакт: (.+)/) || [])[1] || ''
  const finished = code === 'd' || code === 'x'

  await tgCall('editMessageText', {
    chat_id: chatId,
    message_id: cb.message.message_id,
    text: lines.join('\n'),
    disable_web_page_preview: true,
    reply_markup: keyboard(contact, finished),
  })
  await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: label })
  return NextResponse.json({ ok: true })
}
