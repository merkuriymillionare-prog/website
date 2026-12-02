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
  w: 'В работе',
  p: 'Оплачено',
  d: 'Готово',
  x: 'Отклонено',
}

export function keyboard(contact: string, id: string, finished = false) {
  const rows: Array<Array<Record<string, string>>> = []
  const url = contactUrl(contact)
  if (url) rows.push([{ text: 'Написать клиенту', url }])
  rows.push([{ text: 'Отправить сборку клиенту', callback_data: `dl:${id}` }])
  if (!finished) rows.push([{ text: 'Запросить оплату Stars', callback_data: `pay:${id}` }])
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
  rows.push([{ text: 'В чёрный список', callback_data: `bn:${id}` }])
  return { inline_keyboard: rows }
}

// Готовые сообщения клиенту (кнопки под сообщением «Клиент подключился»)
export const CLIENT_MSG: Record<string, string> = {
  p: 'Оплата получена, спасибо! Начинаю собирать твою сборку.',
  w: 'Твоя заявка в работе. Как будет готово, пришлю сюда.',
  d: 'Сборка готова! Файлы и инструкция выше. Если что-то не так, напиши сюда.',
  x: 'Заявка отменена. Если это ошибка или нужны уточнения, напиши сюда.',
}

export function clientKeyboard(username?: string) {
  const rows: Array<Array<Record<string, string>>> = []
  if (username) rows.push([{ text: 'Открыть чат клиента', url: `https://t.me/${username}` }])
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
  'Оцени сборку, пожалуйста: нажми от 1 до 5. Потом можно написать пару слов. Отзыв появится на сайте с твоим именем и аватаркой из Telegram.'
export const starsKeyboard = (id: string) => ({
  inline_keyboard: [[1, 2, 3, 4, 5].map((n) => ({ text: '★'.repeat(n), callback_data: `rv:${id}:${n}` }))],
})

// ---- оплата Telegram Stars ----
// STAR_RUB — сколько рублей считаем за одну звезду (по умолчанию 1.5). Меняй в Vercel, чтобы цены сходились с реальностью.
export const starRub = () => Math.max(0.1, Number(process.env.STAR_RUB) || 1.5)
export const starsFor = (rub: number) => Math.max(1, Math.ceil(rub / starRub()))

// Тема заявки в группе-форуме. Если группа без тем или у бота нет прав, вернёт undefined, и всё идёт в общий чат.
export async function createOrderTopic(chat: string, name: string): Promise<number | undefined> {
  try {
    const r = await tgJson('createForumTopic', { chat_id: chat, name: name.slice(0, 120) })
    return r?.message_thread_id ? Number(r.message_thread_id) : undefined
  } catch {
    return undefined
  }
}

// ---- оплата в TON на кошелёк владельца (TON_WALLET). Платёж узнаём по комментарию NW<номер заявки>.
export const tonWallet = () => (process.env.TON_WALLET || '').trim()
export const tonComment = (id: string) => `NW${id}`

/** Курс TON в рублях: CoinGecko, запасной вариант TON_RUB_RATE из окружения */
export async function tonRubRate(): Promise<number> {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=rub', { cache: 'no-store' })
    const j = await r.json()
    const v = Number(j?.['the-open-network']?.rub)
    if (v > 0) return v
  } catch {
    /* берём запасной курс */
  }
  return Number(process.env.TON_RUB_RATE) || 0
}

/** Ищем входящий перевод с нужным комментарием и суммой (toncenter v2, нужен TONCENTER_KEY только при больших нагрузках) */
export async function findTonPayment(comment: string, minNano: number, since: number): Promise<{ nano: number; hash: string } | null> {
  const w = tonWallet()
  if (!w) return null
  try {
    const key = process.env.TONCENTER_KEY ? `&api_key=${encodeURIComponent(process.env.TONCENTER_KEY)}` : ''
    const r = await fetch(`https://toncenter.com/api/v2/getTransactions?address=${encodeURIComponent(w)}&limit=40${key}`, { cache: 'no-store' })
    const j = await r.json()
    for (const t of j?.result || []) {
      const m = t?.in_msg
      if (!m || !m.source) continue
      const nano = Number(m.value || 0)
      if (String(m.message || '').trim() === comment && nano >= minNano && Number(t.utime || 0) * 1000 >= since - 60000) {
        return { nano, hash: String(t?.transaction_id?.hash || '') }
      }
    }
  } catch {
    /* сеть: проверим при следующем нажатии */
  }
  return null
}
