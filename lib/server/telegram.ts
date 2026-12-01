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

// Вызов с разбором ответа (нужен для getFile, getUserProfilePhotos)
export async function tgJson(method: string, payload: Record<string, unknown>): Promise<any> {
  const r = await fetch(tgApi(method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const j = await r.json().catch(() => null)
  return j && j.ok ? j.result : null
}

// Вызов с кодом ответа (нужен рассылке: 403 значит «бот заблокирован»)
export async function tgRaw(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; code: number }> {
  try {
    const r = await fetch(tgApi(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    return { ok: r.ok, code: r.status }
  } catch {
    return { ok: false, code: 0 }
  }
}

export async function tgSend(payload: Record<string, unknown>) {
  const r = await fetch(tgApi('sendMessage'), {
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
  n: '🆕 Новая',
  w: '🔧 В работе',
  p: '💰 Оплачено',
  d: '✅ Готово',
  x: '❌ Отклонено',
}

export function keyboard(contact: string, id: string, finished = false) {
  const rows: Array<Array<Record<string, string>>> = []
  const url = contactUrl(contact)
  if (url) rows.push([{ text: '✉️ Написать клиенту', url }])
  rows.push([{ text: '📦 Отправить сборку клиенту', callback_data: `dl:${id}` }])
  if (!finished) rows.push([{ text: '💫 Запросить оплату Stars', callback_data: `pay:${id}` }])
  if (!finished) {
    rows.push([
      { text: STATUS.w, callback_data: `st:w:${id}` },
      { text: STATUS.p, callback_data: `st:p:${id}` },
    ])
    rows.push([
      { text: STATUS.d, callback_data: `st:d:${id}` },
      { text: STATUS.x, callback_data: `st:x:${id}` },
    ])
  }
  rows.push([{ text: '🚫 В чёрный список', callback_data: `bn:${id}` }])
  return { inline_keyboard: rows }
}

// Готовые сообщения клиенту (кнопки под сообщением «Клиент подключился»)
export const CLIENT_MSG: Record<string, string> = {
  p: '💰 Оплата получена, спасибо! Начинаю собирать твою сборку.',
  w: '🔧 Твоя заявка в работе. Как будет готово, пришлю сюда.',
  d: '✅ Сборка готова! Файлы и инструкция выше. Если что-то не так, напиши сюда.',
  x: '❌ Заявка отменена. Если это ошибка или нужны уточнения, напиши сюда.',
}

export function clientKeyboard(username?: string) {
  const rows: Array<Array<Record<string, string>>> = []
  if (username) rows.push([{ text: '✉️ Открыть чат клиента', url: `https://t.me/${username}` }])
  return { inline_keyboard: rows }
}

// Рабочее время для автоответа. WORK_HOURS="10-23" (по умолчанию), WORK_TZ="Europe/Moscow" (по умолчанию).
// WORK_HOURS="0-24" — всегда «на связи».
export function isWorkingNow(): boolean {
  const [a, b] = (process.env.WORK_HOURS || '10-23').split('-').map(Number)
  if (!(a >= 0 && b > a)) return true
  const h = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: process.env.WORK_TZ || 'Europe/Moscow' }).format(new Date())
  )
  return h >= a && h < b
}

export const AWAY_TEXT = 'Привет! Сейчас я не на связи, отвечу как буду свободен. Заявка и сообщение сохранены.'
export const BUSY_TEXT = 'Получил, скоро отвечу.'

// Просьба об отзыве после выдачи сборки
export const REVIEW_ASK =
  '⭐ Оцени сборку, пожалуйста: нажми от 1 до 5. Потом можно написать пару слов. Отзыв появится на сайте с твоим именем и аватаркой из Telegram.'
export const starsKeyboard = (id: string) => ({
  inline_keyboard: [[1, 2, 3, 4, 5].map((n) => ({ text: '★'.repeat(n), callback_data: `rv:${id}:${n}` }))],
})

// ---- оплата Telegram Stars ----
// STAR_RUB — сколько рублей считаем за одну звезду (по умолчанию 1.5). Меняй в Vercel, чтобы цены сходились с реальностью.
export const starRub = () => Math.max(0.1, Number(process.env.STAR_RUB) || 1.5)
export const starsFor = (rub: number) => Math.max(1, Math.ceil(rub / starRub()))
