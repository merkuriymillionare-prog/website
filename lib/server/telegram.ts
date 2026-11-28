// Общие функции для работы с Telegram-ботом (заявки из конструктора).
export const tgApi = (method: string) =>
  `${process.env.TG_API_BASE || 'https://api.telegram.org'}/bot${process.env.TG_BOT_TOKEN}/${method}`

export async function tgCall(method: string, payload: Record<string, unknown>) {
  const r = await fetch(tgApi(method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return r.ok
}

// Ссылка на клиента по тому, что он указал в «Контакт» (ник Telegram или ссылка на VK/Telegram).
export function contactUrl(contact: string): string | null {
  const c = contact.trim()
  const m = c.match(/^@([A-Za-z0-9_]{4,32})$/)
  if (m) return `https://t.me/${m[1]}`
  const t = c.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,32})/i)
  if (t) return `https://t.me/${t[1]}`
  const v = c.match(/(?:https?:\/\/)?((?:m\.)?vk\.(?:com|ru)\/[A-Za-z0-9_.]+)/i)
  if (v) return `https://${v[1]}`
  if (/^[A-Za-z0-9_]{5,32}$/.test(c)) return `https://t.me/${c}`
  return null
}

export const STATUS: Record<string, string> = {
  w: '🔧 В работе',
  p: '💰 Оплачено',
  d: '✅ Готово',
  x: '❌ Отклонено',
}

export function keyboard(contact: string, finished = false) {
  const rows: Array<Array<Record<string, string>>> = []
  const url = contactUrl(contact)
  if (url) rows.push([{ text: '✉️ Написать клиенту', url }])
  if (!finished) {
    rows.push([
      { text: STATUS.w, callback_data: 'st:w' },
      { text: STATUS.p, callback_data: 'st:p' },
    ])
    rows.push([
      { text: STATUS.d, callback_data: 'st:d' },
      { text: STATUS.x, callback_data: 'st:x' },
    ])
  }
  return { inline_keyboard: rows }
}
