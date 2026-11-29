/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server'
import {
  dbOn, dbPing, delPromo, delTemp, getFlag, getOrder, getReview, getTemp, listOrders, listPromos, listReviews, once, patchOrder,
  saveReview, setFlag, setPromo, setTemp,
  type Order, type OrderStatus,
} from '@/lib/server/db'
import {
  AWAY_TEXT, BUSY_TEXT, CLIENT_MSG, REVIEW_ASK, STATUS, clientKeyboard, isWorkingNow, keyboard, starsKeyboard, tgCall, tgJson,
} from '@/lib/server/telegram'

// Webhook бота: кнопки статусов, команды владельца (/orders, /stats, /promo…) и переписка с клиентами.
// Бот работает без базы (кнопки и пересылка), а команды /orders, /stats, промокоды требуют подключённой базы.
export const dynamic = 'force-dynamic'

const OPEN: OrderStatus[] = ['n', 'w', 'p']
const NO_DB = 'База не подключена: добавь Upstash Redis в Vercel (инструкция в README), тогда заработают заявки списком, статистика и промокоды.'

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
  const owner = String(process.env.TG_CHAT_ID)
  try {
    if (upd?.message) await handleMessage(upd.message, owner)
    else if (upd?.callback_query) await handleCallback(upd.callback_query, owner)
  } catch (e) {
    console.error('telegram webhook error', e)
  }
  return NextResponse.json({ ok: true })
}

const send = (chat: string, text: string, extra: Record<string, any> = {}) => {
  if (extra.reply_markup && !extra.reply_markup.inline_keyboard?.length) delete extra.reply_markup // пустую клавиатуру не шлём
  return tgCall('sendMessage', { chat_id: chat, text, disable_web_page_preview: true, ...extra })
}

const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (m < 60) return `${m} мин`
  if (m < 60 * 24) return `${Math.round(m / 60)} ч`
  return `${Math.round(m / 1440)} дн`
}

// ---------------- кнопки ----------------
async function handleCallback(cb: any, owner: string) {
  const chatId = String(cb.message?.chat?.id ?? '')
  const data0 = String(cb.data || '')
  if (data0.startsWith('rv:')) return clientRate(cb, chatId, data0)
  if (chatId !== owner) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нет доступа' })
    return
  }
  const data = String(cb.data || '')

  // открыть заявку из списка /orders
  if (data.startsWith('op:')) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    await showOrder(owner, data.slice(3))
    return
  }

  // «Отправить сборку клиенту»: ждём от тебя следующее сообщение со ссылкой и текстом
  if (data.startsWith('dl:')) {
    const id = data.slice(3)
    if (!dbOn()) {
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нужна база (Upstash)' })
      return
    }
    await setTemp('deliver', id, 3600)
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    await send(owner, `📦 Заявка №${id}: пришли одним сообщением ссылку на сборку и свой текст (можно файлом). Я отправлю это клиенту и попрошу отзыв.\nОтмена: /cancel`)
    return
  }

  // показать/скрыть отзыв на сайте: rp:<id>:<1|0>
  const rp = data.match(/^rp:([A-Za-z0-9]+):([01])$/)
  if (rp) {
    const r = await getReview(rp[1]).catch(() => null)
    if (!r) {
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Отзыв не найден' })
      return
    }
    r.shown = rp[2] === '1'
    await saveReview(r)
    await tgCall('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message.message_id, reply_markup: reviewKb(r.id, r.shown) })
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: r.shown ? 'Показан на сайте' : 'Скрыт с сайта' })
    return
  }

  // статус заявки: st:<код>:<id>  (старый формат st:<код> тоже работает)
  const m = data.match(/^st:([wpdx])(?::([A-Z0-9]+))?$/)
  if (!m) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    return
  }
  const code = m[1] as OrderStatus
  const text: string = cb.message?.text || ''
  const id = m[2] || (text.match(/№([A-Z0-9]+)/) || [])[1]
  if (!id) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    return
  }

  const lines = text.split('\n')
  lines[0] = `${STATUS[code]} · заявка №${id}`
  const contact = (text.match(/Контакт: (.+)/) || [])[1] || ''
  await tgCall('editMessageText', {
    chat_id: chatId,
    message_id: cb.message.message_id,
    text: lines.join('\n'),
    disable_web_page_preview: true,
    reply_markup: keyboard(contact, id, code === 'd' || code === 'x'),
  })

  // обновляем базу и сообщаем клиенту, если он подключён к боту
  let notified = false
  if (dbOn()) {
    const o = await patchOrder(id, { status: code }).catch(() => null)
    if (o?.clientChat && CLIENT_MSG[code]) notified = await send(o.clientChat, CLIENT_MSG[code])
  }
  await tgCall('answerCallbackQuery', {
    callback_query_id: cb.id,
    text: STATUS[code] + (notified ? ' · клиент уведомлён' : ''),
  })
}

async function showOrder(owner: string, id: string) {
  const o = dbOn() ? await getOrder(id.toUpperCase()).catch(() => null) : null
  if (!o) return void (await send(owner, `Заявка №${id} не найдена.`))
  await send(owner, `${STATUS[o.status]} · заявка №${o.id}\n\n${o.text}`, {
    reply_markup: keyboard(o.contact, o.id, o.status === 'd' || o.status === 'x'),
  })
}

// ---------------- сообщения ----------------
async function handleMessage(m: any, owner: string) {
  const chatId = String(m.chat?.id ?? '')
  if (!chatId) return
  if (chatId === owner) return handleOwner(m, owner)
  if (m.chat?.type !== 'private') return
  return handleClient(m, owner, chatId)
}

// ----- владелец / группа администраторов -----
async function handleOwner(m: any, owner: string) {
  const text: string = (m.text || '').trim()

  // 0) ждём сообщение для выдачи сборки (после кнопки «Отправить сборку клиенту»)
  if (dbOn() && !m.reply_to_message && !text.startsWith('/')) {
    const id = await getTemp('deliver').catch(() => null)
    if (id) return deliver(owner, id, m)
  }

  // 1) ответ реплаем на сообщение про клиента или на заявку → пересылаем клиенту
  const base: string = m.reply_to_message?.text || ''
  if (m.reply_to_message && !text.startsWith('/')) {
    let client = (base.match(/клиент: (\d+)/) || [])[1]
    if (!client && dbOn()) {
      const id = (base.match(/№([A-Z0-9]+)/) || [])[1]
      if (id) client = (await getOrder(id).catch(() => null))?.clientChat || ''
    }
    if (!client) {
      await send(owner, 'Этот клиент ещё не подключился к боту (не нажал «Запустить»). Напиши ему по контакту из заявки.', { reply_to_message_id: m.message_id })
      return
    }
    const ok = await tgCall('copyMessage', { chat_id: client, from_chat_id: owner, message_id: m.message_id })
    await send(owner, ok ? '✅ Отправлено клиенту' : '⚠️ Не удалось отправить (клиент мог заблокировать бота)', { reply_to_message_id: m.message_id })
    return
  }

  if (!text.startsWith('/')) return
  const [raw, ...args] = text.split(/\s+/)
  const cmd = raw.split('@')[0].toLowerCase()

  if (cmd === '/db') return void (await send(owner, await dbPing()))

  if (cmd === '/cancel') {
    if (dbOn()) await delTemp('deliver').catch(() => {})
    return void (await send(owner, 'Отменено.'))
  }

  if (cmd === '/start' || cmd === '/help') {
    return void (await send(
      owner,
      'Команды:\n/orders — открытые заявки\n/order ID — открыть заявку\n/stats — статистика\n' +
        '/promo КОД 10% [макс] — промокод со скидкой в процентах\n/promo КОД 50 [макс] — скидка в рублях\n/promos — список промокодов\n/promo_del КОД — удалить промокод\n' +
        '/reviews — отзывы клиентов (показать или скрыть на сайте)\n/away — включить или выключить автоответ «не на связи»\n\nГотовую сборку отправляй кнопкой «📦 Отправить сборку клиенту» под заявкой.\nКлиенту отвечай реплаем (Reply) на сообщение о нём или на его заявку.'
    ))
  }

  if (cmd === '/away') {
    if (!dbOn()) return void (await send(owner, NO_DB))
    const on = !(await getFlag('away'))
    await setFlag('away', on)
    return void (await send(owner, on ? '🌙 Автоответ включён: клиентам пишу «не на связи».' : '🟢 Автоответ выключен (остаётся только по рабочему времени).'))
  }

  if (!dbOn()) return void (await send(owner, NO_DB))

  if (cmd === '/orders') return ordersList(owner)
  if (cmd === '/order') return showOrder(owner, args[0] || '')
  if (cmd === '/stats') return stats(owner)
  if (cmd === '/reviews') return reviewsList(owner)

  if (cmd === '/promos') {
    const ps = await listPromos()
    if (!ps.length) return void (await send(owner, 'Промокодов нет. Создать: /promo КОД 10%'))
    return void (await send(owner, '🎟 Промокоды:\n\n' + ps.map((p) => `${p.code} · ${p.type === 'percent' ? p.value + '%' : p.value + ' ₽'} · использован ${p.used}${p.max ? ' из ' + p.max : ''}`).join('\n')))
  }
  if (cmd === '/promo_del') {
    const code = (args[0] || '').toUpperCase()
    if (!code) return void (await send(owner, 'Укажи код: /promo_del КОД'))
    await delPromo(code)
    return void (await send(owner, `Промокод ${code} удалён.`))
  }
  if (cmd === '/promo') {
    const code = (args[0] || '').toUpperCase()
    const val = args[1] || ''
    const vm = val.match(/^(\d{1,6})(%?)$/)
    if (!/^[A-Z0-9_-]{3,20}$/.test(code) || !vm) {
      return void (await send(owner, 'Формат: /promo КОД 10% (скидка в процентах) или /promo КОД 50 (скидка в рублях). Третьим числом можно ограничить количество использований: /promo КОД 10% 20'))
    }
    const type = vm[2] ? 'percent' : 'fixed'
    const value = Number(vm[1])
    if (type === 'percent' && (value < 1 || value > 100)) return void (await send(owner, 'Процент должен быть от 1 до 100.'))
    const max = Math.max(0, Number(args[2]) || 0)
    await setPromo({ code, type, value, max })
    return void (await send(owner, `🎟 Промокод ${code} создан: скидка ${type === 'percent' ? value + '%' : value + ' ₽'}${max ? ', не больше ' + max + ' использований' : ', без ограничения'}.`))
  }
}

// ----- выдача сборки и отзывы -----
const reviewKb = (id: string, shown: boolean) => ({
  inline_keyboard: [[shown ? { text: '🙈 Скрыть с сайта', callback_data: `rp:${id}:0` } : { text: '👁 Показать на сайте', callback_data: `rp:${id}:1` }]],
})

async function deliver(owner: string, id: string, m: any) {
  let o: Order | null = null
  try {
    o = await getOrder(id)
  } catch (e) {
    return void (await send(owner, `Ошибка базы: ${(e as Error).message}. Напиши /db для проверки.`))
  }
  if (!o) {
    await delTemp('deliver').catch(() => {})
    return void (await send(owner, `Заявки №${id} нет в базе. Она оформлена до подключения базы или не сохранилась. Оформи новую и проверь /db.`))
  }
  if (!o.clientChat) {
    await delTemp('deliver').catch(() => {})
    return void (await send(owner, `Клиент по заявке №${id} ещё не нажал «Запустить» в боте, поэтому я не могу ему написать. Отправь сборку по контакту (${o.contact}) и попроси нажать кнопку на сайте.`))
  }
  const ok1 = await send(o.clientChat, `✅ Твоя сборка по заявке №${id} готова! Ниже ссылка и инструкция.`)
  const ok2 = ok1 && (await tgCall('copyMessage', { chat_id: o.clientChat, from_chat_id: owner, message_id: m.message_id }))
  if (!ok2) return void (await send(owner, '⚠️ Не удалось отправить (клиент мог заблокировать бота). Сообщение ещё ждёт, пришли заново или /cancel.'))
  await delTemp('deliver').catch(() => {})
  await patchOrder(id, { status: 'd', deliveredAt: Date.now() }).catch(() => {})
  await send(o.clientChat, REVIEW_ASK, { reply_markup: starsKeyboard(id) })
  await send(owner, `✅ Заявка №${id}: сборка отправлена клиенту, статус «Готово», отзыв запрошен.`)
}

// клиент нажал оценку
async function clientRate(cb: any, chatId: string, data: string) {
  const m = data.match(/^rv:([A-Z0-9]+):([1-5])$/)
  const o = m && dbOn() ? await getOrder(m[1]).catch(() => null) : null
  if (!m || !o || o.clientChat !== chatId) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id }))
  if (o.reviewId) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Отзыв уже оставлен, спасибо!' }))
  await setTemp(`rv:${chatId}`, JSON.stringify({ id: m[1], n: Number(m[2]) }), 7 * 86400)
  await tgCall('editMessageText', {
    chat_id: chatId,
    message_id: cb.message.message_id,
    text: `Оценка: ${'★'.repeat(Number(m[2]))}\n\nНапиши пару слов об отзыве одним сообщением. Или отправь /skip, чтобы оставить только оценку.`,
  })
  await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
}

// клиент прислал текст отзыва
async function saveClientReview(m: any, owner: string, chatId: string, pend: { id: string; n: number }, text: string) {
  const o = await getOrder(pend.id).catch(() => null)
  await delTemp(`rv:${chatId}`).catch(() => {})
  if (!o || o.reviewId) return
  const name = String(m.from?.first_name || 'Клиент').trim().slice(0, 30) || 'Клиент'
  const photos = await tgJson('getUserProfilePhotos', { user_id: m.from?.id, limit: 1 }).catch(() => null)
  const sizes = photos?.photos?.[0]
  const avatar: string | undefined = sizes?.length ? (sizes.find((s: any) => s.width >= 160) || sizes[sizes.length - 1]).file_id : undefined
  const clean = text.trim().slice(0, 600)
  const id = Math.random().toString(36).slice(2, 8).toUpperCase()
  const shown = pend.n >= 4 && clean.length >= 3 // хорошие отзывы сразу на сайт, остальные ждут твоего решения
  await saveReview({ id, orderId: o.id, chat: chatId, name, avatar, stars: pend.n, text: clean, shown, createdAt: Date.now() })
  await patchOrder(o.id, { reviewId: id }).catch(() => {})
  await send(chatId, shown ? 'Спасибо за отзыв! Он появится на сайте. 💙' : 'Спасибо за отзыв! 💙')
  await send(owner, `⭐ Новый отзыв · заявка №${o.id}\n${name}: ${'★'.repeat(pend.n)}${'☆'.repeat(5 - pend.n)}\n\n${clean || '(только оценка)'}\n\n${shown ? 'Уже показан на сайте.' : 'На сайте скрыт, пока ты не нажмёшь кнопку.'}`, {
    reply_markup: clean ? reviewKb(id, shown) : undefined,
  })
}

async function reviewsList(owner: string) {
  const rs = (await listReviews(10)).filter((r) => r.text)
  if (!rs.length) return void (await send(owner, 'Отзывов пока нет.'))
  for (const r of rs) {
    await send(owner, `${r.shown ? '👁 На сайте' : '🙈 Скрыт'} · №${r.orderId}\n${r.name}: ${'★'.repeat(r.stars)}\n\n${r.text}`, { reply_markup: reviewKb(r.id, r.shown) })
  }
}

async function ordersList(owner: string) {
  const open = (await listOrders(300)).filter((o) => OPEN.includes(o.status))
  if (!open.length) return void (await send(owner, '📋 Открытых заявок нет 🎉'))
  const shown = open.slice(0, 25)
  const lines = shown.map((o) => `${STATUS[o.status].split(' ')[0]} №${o.id} · ${o.contact} · ${o.final} ₽ · ${ago(o.createdAt)} назад`)
  const rows: Array<Array<Record<string, string>>> = []
  for (let i = 0; i < shown.length; i += 3) rows.push(shown.slice(i, i + 3).map((o) => ({ text: `№${o.id}`, callback_data: `op:${o.id}` })))
  await send(owner, `📋 Открытые заявки (${open.length}${open.length > shown.length ? ', показаны 25 последних' : ''}):\n\n${lines.join('\n')}\n\nНажми на номер, чтобы открыть заявку.`, { reply_markup: { inline_keyboard: rows } })
}

async function stats(owner: string) {
  const all = await listOrders(500)
  const DAY = 86400000
  const block = (days: number) => {
    const part = all.filter((o) => Date.now() - o.createdAt < days * DAY)
    const sum = (f: (o: Order) => boolean) => part.filter(f).reduce((s, o) => s + o.final, 0)
    const paid = part.filter((o) => o.status === 'p' || o.status === 'd')
    return (
      `Заявок: ${part.length} (на ${sum((o) => o.status !== 'x')} ₽, без отклонённых)\n` +
      `Оплачено/готово: ${paid.length} на ${sum((o) => o.status === 'p' || o.status === 'd')} ₽\n` +
      `Отклонено: ${part.filter((o) => o.status === 'x').length}`
    )
  }
  const open = all.filter((o) => OPEN.includes(o.status))
  const by = (s: OrderStatus) => open.filter((o) => o.status === s).length
  await send(
    owner,
    `📊 Статистика\n\nЗа 7 дней\n${block(7)}\n\nЗа 30 дней\n${block(30)}\n\nСейчас открыто: ${open.length} (новых ${by('n')}, в работе ${by('w')}, оплачено ${by('p')})`
  )
}

// ----- клиент -----
async function handleClient(m: any, owner: string, chatId: string) {
  const who = [m.from?.first_name, m.from?.username ? '@' + m.from.username : ''].filter(Boolean).join(' ') || 'без имени'
  const text: string = m.text || ''
  const start = text.match(/^\/start(?:\s+([A-Za-z0-9]{3,10}))?/)

  // клиент пишет текст отзыва после выбора оценки
  if (!start && text && dbOn()) {
    const raw = await getTemp(`rv:${chatId}`).catch(() => null)
    if (raw) {
      const pend = JSON.parse(raw)
      const skip = text.trim().toLowerCase() === '/skip'
      if (skip || !text.startsWith('/')) return saveClientReview(m, owner, chatId, pend, skip ? '' : text)
    }
  }

  if (start) {
    const id = start[1]?.toUpperCase()
    if (!id) {
      return void (await send(chatId, 'Привет! Это бот NELACOSTE WORK. Оформи заявку в конструкторе на сайте, и сборка придёт сюда.\nhttps://www.nelacostework.me/'))
    }
    let o: Order | null = null
    if (dbOn()) o = await patchOrder(id, { clientChat: chatId }).catch(() => null)
    await send(chatId, `✅ Заявка №${id} принята. Сюда в этот чат придёт твоя сборка, когда она будет готова. Если есть вопросы, просто напиши сообщением.`)
    const info = o ? `\nК оплате: ${o.final} ₽ · ${STATUS[o.status]}` : ''
    await send(owner, `🔗 Клиент подключился · заявка №${id}\nклиент: ${chatId}\n${who}${info}\n\nОтветь (Reply) на это сообщение файлом, архивом или ссылкой — бот перешлёт всё клиенту.`, {
      reply_markup: clientKeyboard(m.from?.username),
    })
    return
  }

  // любое другое сообщение → тебе
  const head = `💬 Сообщение от клиента\nклиент: ${chatId}\n${who}\n(ответь реплаем на это сообщение)`
  if (text) await send(owner, `${head}\n\n${text}`, { reply_markup: clientKeyboard(m.from?.username) })
  else {
    await tgCall('copyMessage', { chat_id: owner, from_chat_id: chatId, message_id: m.message_id })
    await send(owner, head, { reply_markup: clientKeyboard(m.from?.username) })
  }

  // автоответ: «не на связи» (вручную /away или вне рабочего времени) раз в 6 часов, иначе короткое «получил»
  const away = (await getFlag('away').catch(() => false)) || !isWorkingNow()
  if (away) {
    if (await once(`away:${chatId}`, 6 * 3600)) await send(chatId, AWAY_TEXT)
  } else if (await once(`busy:${chatId}`, 3600)) {
    await send(chatId, BUSY_TEXT)
  }
}
