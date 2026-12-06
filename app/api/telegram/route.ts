/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isVk, vkSend } from '@/lib/server/vk'
import { endAllSessions } from '@/lib/server/session'
import { createReset, getChallenge, getCred, loginOf, setChallenge, setCred, takePending } from '@/lib/server/pass'
import {
  addLog, ban, banKeyId, banKeyUser, checkPromoFor, countSubs, createLoginCode, createLoginLink, hit, setAcctPromo, dbOn, dbPing, delPromo, delTemp, getFlag, getOrder, getOrderTopic, orderIdByTopic, getPromo, getReview, getTemp, isBanned, listBans,
  listOrders, listUserOrders, listPromos, listReviews, listSubs, once, patchOrder, saveReview, setFlag, setPromo, setTemp, subscribe, unban, unsubscribe,
  type Order, type OrderStatus, type Promo,
} from '@/lib/server/db'
import {
  AWAY_TEXT, BUSY_TEXT, CLIENT_MSG, findTonPayment, tonComment, tonRubRate, tonWallet, REVIEW_ASK, STATUS, clientKeyboard, isWorkingNow, keyboard, starsFor, starsKeyboard, tgCall, tgJson, tgRaw,
} from '@/lib/server/telegram'

// Webhook бота: кнопки статусов, команды владельца (/orders, /stats, /promo…) и переписка с клиентами.
// Бот работает без базы (кнопки и пересылка), а команды /orders, /stats, промокоды требуют подключённой базы.
export const dynamic = 'force-dynamic'
export const maxDuration = 60 // рассылка отправляет сообщения порциями до ~40 секунд

const OPEN: OrderStatus[] = ['n', 'w', 'p']
const NO_DB = 'База не подключена: добавь Upstash Redis в Vercel (инструкция в README), тогда заработают заявки списком, статистика и промокоды.'

export async function POST(req: Request) {
  // Секрет вебхука обязателен: без него любой мог бы прислать поддельное «сообщение владельца».
  const secret = process.env.TG_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'no_webhook_secret' }, { status: 503 })
  if (req.headers.get('x-telegram-bot-api-secret-token') !== secret) {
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
  await ensureCommands(owner, false)
  try {
    if (upd?.pre_checkout_query) await preCheckout(upd.pre_checkout_query)
    else if (upd?.message?.successful_payment) await paid(upd.message, owner)
    else if (upd?.message) await als.run({ thread: upd.message.message_thread_id }, () => handleMessage(upd.message, owner))
    else if (upd?.callback_query) await als.run({ thread: upd.callback_query.message?.message_thread_id }, () => handleCallback(upd.callback_query, owner))
  } catch (e) {
    console.error('telegram webhook error', e)
  }
  return NextResponse.json({ ok: true })
}

// Меню команд (кнопка «Меню» рядом с полем ввода). Ставится само раз в сутки, вручную: /setup
const CLIENT_CMDS = [
  { command: 'start', description: 'Начать' },
  { command: 'menu', description: 'Меню' },
  { command: 'myorders', description: 'Мои заказы' },
  { command: 'login', description: 'Код для входа на сайт' },
  { command: 'resetpass', description: 'Сбросить пароль от сайта' },
  { command: 'logout_all', description: 'Выйти на сайте со всех устройств' },
  { command: 'promo', description: 'Ввести промокод' },
  { command: 'stop', description: 'Отключить рекламу' },
]
const OWNER_CMDS = [
  { command: 'orders', description: 'Открытые заявки' },
  { command: 'stats', description: 'Статистика' },
  { command: 'promos', description: 'Промокоды кнопками' },
  { command: 'reviews', description: 'Отзывы' },
  { command: 'broadcast', description: 'Рассылка рекламы' },
  { command: 'subs', description: 'Сколько подписчиков' },
  { command: 'bans', description: 'Чёрный список' },
  { command: 'away', description: 'Автоответ «не на связи»' },
  { command: 'refund', description: 'Вернуть Stars по заявке' },
  { command: 'db', description: 'Проверить базу' },
  { command: 'help', description: 'Справка' },
]
async function ensureCommands(owner: string, force: boolean) {
  try {
    if (!force && !(await once('cmds:v1', 86400))) return
    await tgCall('setMyCommands', { commands: CLIENT_CMDS })
    await tgCall('setMyCommands', { commands: [...OWNER_CMDS, ...CLIENT_CMDS], scope: { type: 'chat', chat_id: owner } })
    await tgCall('setChatMenuButton', { menu_button: { type: 'commands' } })
  } catch {
    /* не критично */
  }
}

// Тема, в которой сейчас работаем (в группе-форуме): ответы владельцу идут в ту же тему
const als = new AsyncLocalStorage<{ thread?: number }>()
const curThread = () => als.getStore()?.thread
const topicOf = async (orderId?: string): Promise<{ message_thread_id?: number }> => {
  if (!orderId || !dbOn()) return {}
  const t = await getOrderTopic(orderId).catch(() => undefined)
  return t ? { message_thread_id: t } : {}
}
const send = async (chat: string, text: string, extra: Record<string, any> = {}) => {
  if (isVk(chat)) return vkSend(chat, text) // клиент из VK: пишем ему в сообщения сообщества
  if (extra.reply_markup && !extra.reply_markup.inline_keyboard?.length) delete extra.reply_markup // пустую клавиатуру не шлём
  const th = extra.message_thread_id ?? (chat === process.env.TG_CHAT_ID ? curThread() : undefined)
  const base = { chat_id: chat, text, disable_web_page_preview: true, ...extra }
  delete (base as any).message_thread_id
  if (th) {
    if (await tgCall('sendMessage', { ...base, message_thread_id: th })) return true
  }
  return tgCall('sendMessage', base) // тема удалена или её нет: пишем в общий чат
}
// сообщение мастера клиенту: в Telegram копией, в VK только текстом и ссылками (файлы VK-бот не передаёт)
const toClient = async (client: string, owner: string, m: any): Promise<boolean> => {
  if (isVk(client)) {
    const t = String(m.text || m.caption || '').trim()
    return t ? vkSend(client, t) : false
  }
  return tgCall('copyMessage', { chat_id: client, from_chat_id: owner, message_id: m.message_id })
}
// копия сообщения владельцу, в тему заявки
const copyToOwner = async (owner: string, fromChat: string, mid: number, th?: number) => {
  if (th && (await tgCall('copyMessage', { chat_id: owner, from_chat_id: fromChat, message_id: mid, message_thread_id: th }))) return true
  return tgCall('copyMessage', { chat_id: owner, from_chat_id: fromChat, message_id: mid })
}
const syncTopic = async (owner: string, id: string, code: OrderStatus) => {
  if (!dbOn()) return
  const t = await getOrderTopic(id).catch(() => undefined)
  if (!t) return
  await tgCall(code === 'd' || code === 'x' ? 'closeForumTopic' : 'reopenForumTopic', { chat_id: owner, message_thread_id: t })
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
  if (data0.startsWith('lg:')) return loginDecision(cb, chatId, data0)
  if (data0.startsWith('rv:')) return clientRate(cb, chatId, data0)
  if (data0.startsWith('cm:')) return clientMenuCb(cb, chatId, data0)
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
  if (data.startsWith('pay:')) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    const o = await getOrder(data.slice(4))
    if (!o) return void (await send(owner, 'Заявка не найдена.'))
    if (o.clientChat && isVk(o.clientChat)) return void (await send(owner, 'Клиент из VK: оплата звёздами в VK недоступна. Договорись об оплате в чате или пусть оплатит в Telegram-боте.'))
    if (!o.clientChat) return void (await send(owner, 'Клиент ещё не запускал бота, счёт отправить некому. Попроси его нажать «Запустить» по ссылке после заявки.'))
    const ok = await sendInvoice(o)
    return void (await send(owner, ok ? `Счёт на ${starsFor(o.final)} Stars отправлен клиенту (заявка №${o.id}).` : 'Не получилось отправить счёт. Проверь, что клиент не заблокировал бота.'))
  }
  if (data.startsWith('dl:')) {
    const id = data.slice(3)
    if (!dbOn()) {
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нужна база (Upstash)' })
      return
    }
    await setTemp('deliver', id, 3600)
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    await send(owner, `Заявка №${id}: пришли одним сообщением ссылку на сборку и свой текст (можно файлом). Я отправлю это клиенту и попрошу отзыв.\nОтмена: /cancel`)
    return
  }

  // промокоды: включить/выключить и удалить одной кнопкой
  const pc = data.match(/^p([td]):([A-Za-z0-9_-]{3,20})$/)
  if (pc) {
    const code = pc[2]
    if (pc[1] === 'd') {
      await delPromo(code)
      await tgCall('editMessageText', { chat_id: chatId, message_id: cb.message.message_id, text: `Промокод ${code} удалён.` })
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Удалён' })
      return
    }
    const p = await getPromo(code).catch(() => null)
    if (!p) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Промокод не найден' }))
    p.off = !p.off
    await setPromo({ code: p.code, type: p.type, value: p.value, max: p.max, off: p.off })
    const v = promoView(p)
    await tgCall('editMessageText', { chat_id: chatId, message_id: cb.message.message_id, text: v.text, reply_markup: v.kb })
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: p.off ? 'Выключен' : 'Включён' })
    return
  }

  // чёрный список: кнопка под заявкой и «разбанить» из списка
  if (data.startsWith('bn:')) {
    const o = dbOn() ? await getOrder(data.slice(3)).catch(() => null) : null
    if (!o) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Заявки нет в базе' }))
    const keys = [o.tgId || o.clientChat ? banKeyId((o.tgId || o.clientChat) as string) : '', /^(@|https?:\/\/t\.me\/|t\.me\/)/i.test(o.contact) ? banKeyUser(o.contact) : ''].filter(Boolean)
    if (!keys.length) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Нечего банить: нет id и ника' }))
    for (const k of keys) await ban(k)
    await addLog('ban', `Бот: в чёрный список ${keys.join(', ')} (заявка ${o.id})`)
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'В чёрном списке' })
    await send(owner, `В чёрный список: ${keys.map((k) => k.replace(/^id:/, 'id ').replace(/^u:/, '@')).join(', ')}\nСнять: /unban ${keys[0].replace(/^id:/, '').replace(/^u:/, '@')}`)
    return
  }
  if (data.startsWith('ub:')) {
    await unban(data.slice(3))
    await addLog('ban', `Бот: разбан ${data.slice(3)}`)
    await tgCall('editMessageText', { chat_id: chatId, message_id: cb.message.message_id, text: `Разбанен: ${data.slice(3).replace(/^id:/, 'id ').replace(/^u:/, '@')}` })
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    return
  }

  // рассылка: bc:go (запустить), bc:next (продолжить), bc:no (отмена)
  if (data.startsWith('bc:')) {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
    const op = data.slice(3)
    if (op === 'no') {
      await delTemp('bc:draft').catch(() => {})
      await tgCall('editMessageText', { chat_id: chatId, message_id: cb.message.message_id, text: 'Рассылка отменена.' })
    } else if (op === 'go') {
      await tgCall('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } })
      await bcStart(owner)
    } else if (op === 'next') {
      await tgCall('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } })
      await bcRun(owner)
    }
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
    await syncTopic(String(process.env.TG_CHAT_ID), id, code)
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
  if (m.chat?.type === 'private' && dbOn()) {
    const t = String(m.text || '').trim()
    const reg = t.match(/^\/start(?:@\w+)?\s+reg_([0-9a-f]{32})$/)
    if (reg) return finishRegistration(m, chatId, reg[1])
    if (/^\/resetpass(@\w+)?$/i.test(t)) return resetPassword(chatId)
  }
  if (chatId === owner) return handleOwner(m, owner)
  if (m.chat?.type !== 'private') return
  if (dbOn()) {
    // из чёрного списка бот не отвечает и ничего не пересылает
    const banned = await isBanned([banKeyId(chatId), m.from?.username ? banKeyUser(m.from.username) : '']).catch(() => false)
    if (banned) return
    // заглушён за флуд: молчим 10 минут
    if (await getTemp(`mute:${chatId}`).catch(() => null)) return
  }
  return handleClient(m, owner, chatId)
}

// ----- владелец / группа администраторов -----
async function handleOwner(m: any, owner: string) {
  const text: string = (m.text || '').trim()
  if (m.forum_topic_created || m.forum_topic_closed || m.forum_topic_reopened || m.forum_topic_edited) return // служебные сообщения тем

  // 000) сообщение в теме заявки: уходит клиенту. Начинается с «.» — это заметка для себя, клиенту не уходит.
  if (m.message_thread_id && dbOn() && !text.startsWith('/')) {
    const tid = await orderIdByTopic(Number(m.message_thread_id)).catch(() => null)
    if (tid) {
      if ((m.text || m.caption || '').trim().startsWith('.')) return
      const pending = await getTemp('deliver').catch(() => null)
      if (pending === tid) return deliver(owner, tid, m)
      const o = await getOrder(tid).catch(() => null)
      if (!o?.clientChat) return void (await send(owner, 'Клиент ещё не нажал «Запустить» у бота, поэтому я не могу ему написать. Напиши по контакту из заявки: ' + (o?.contact || ''), { reply_to_message_id: m.message_id }))
      const ok = await toClient(o.clientChat, owner, m)
      if (ok) await tgCall('setMessageReaction', { chat_id: owner, message_id: m.message_id, reaction: [{ type: 'emoji', emoji: '👍' }] })
      else await send(owner, 'Не удалось отправить. Клиент мог заблокировать бота; в VK уходит только текст и ссылки, без файлов.', { reply_to_message_id: m.message_id })
      return
    }
  }

  // 00) ждём рекламное сообщение для рассылки (после /broadcast)
  if (dbOn() && !m.reply_to_message && !text.startsWith('/')) {
    if (await getTemp('bc:compose').catch(() => null)) return bcPreview(owner, m)
  }

  // 0) ждём сообщение для выдачи сборки (после кнопки «Отправить сборку клиенту»)
  if (dbOn() && !m.reply_to_message && !text.startsWith('/')) {
    const id = await getTemp('deliver').catch(() => null)
    if (id) return deliver(owner, id, m)
  }

  // 1) ответ реплаем на сообщение про клиента или на заявку → пересылаем клиенту
  const base: string = m.reply_to_message?.text || ''
  if (m.reply_to_message && !text.startsWith('/')) {
    // Ищем получателя только в первых строках: ниже идёт текст клиента, подделать там «клиент: …» нельзя
    const top = base.split('\n').slice(0, 3).join('\n')
    let client = (top.match(/клиент: (vk\d+|\d+)/) || [])[1]
    if (!client && dbOn()) {
      const id = (base.split('\n')[0].match(/№([A-Z0-9]+)/) || [])[1]
      if (id) client = (await getOrder(id).catch(() => null))?.clientChat || ''
    }
    if (!client) {
      await send(owner, 'Этот клиент ещё не подключился к боту (не нажал «Запустить»). Напиши ему по контакту из заявки.', { reply_to_message_id: m.message_id })
      return
    }
    const ok = await toClient(client, owner, m)
    await send(owner, ok ? 'Отправлено клиенту' : 'Не удалось отправить. Клиент мог заблокировать бота; в VK уходит только текст и ссылки, без файлов.', { reply_to_message_id: m.message_id })
    return
  }

  if (!text.startsWith('/')) return
  const [raw, ...args] = text.split(/\s+/)
  const cmd = raw.split('@')[0].toLowerCase()

  if (cmd === '/refund') {
    const id = (args[0] || '').toUpperCase()
    const o = id ? await getOrder(id) : null
    if (!o || !o.chargeId || !o.payerId) return void (await send(owner, 'Формат: /refund НОМЕР_ЗАЯВКИ. Вернуть можно только заявку, оплаченную Stars.'))
    const r = await tgRaw('refundStarPayment', { user_id: Number(o.payerId), telegram_payment_charge_id: o.chargeId })
    if (!r.ok) return void (await send(owner, 'Telegram не принял возврат. Возможно, он уже сделан.'))
    await patchOrder(id, { status: 'x', paidAt: undefined, chargeId: undefined })
    if (o.clientChat) await send(o.clientChat, `Оплата по заявке №${id} возвращена звёздами. Если нужны вопросы, напиши сюда.`)
    return void (await send(owner, `Возврат по заявке №${id} выполнен, заявка отменена.`))
  }
  if (cmd === '/setup') {
    await ensureCommands(owner, true)
    return void (await send(owner, 'Меню команд обновлено. Закрой и открой чат с ботом, если не видно: кнопка «Меню» слева от поля ввода.'))
  }
  if (cmd === '/db') return void (await send(owner, await dbPing()))

  if (cmd === '/cancel') {
    if (dbOn()) {
      await delTemp('deliver').catch(() => {})
      await delTemp('bc:compose').catch(() => {})
      await delTemp('bc:draft').catch(() => {})
    }
    return void (await send(owner, 'Отменено.'))
  }

  if (cmd === '/start' || cmd === '/help') {
    return void (await send(
      owner,
      'Команды:\n/orders: открытые заявки\n/order ID: открыть заявку\n/stats: статистика\n' +
        '/promo КОД 10% [макс]: промокод со скидкой в процентах\n/promo КОД 50 [макс]: скидка в рублях\n/promos: список промокодов\n/promo_del КОД: удалить промокод\n' +
        '/reviews: отзывы клиентов (показать или скрыть на сайте)\n/broadcast: рассылка рекламы подписчикам, /subs: сколько их\n/ban ID или @ник, /unban, /bans: чёрный список\n/away: включить или выключить автоответ «не на связи»\n/refund НОМЕР: вернуть оплату Stars по заявке\n\nГотовую сборку отправляй кнопкой «Отправить сборку клиенту» под заявкой.\nКлиенту отвечай реплаем (Reply) на сообщение о нём или на его заявку.'
    ))
  }

  if (cmd === '/away') {
    if (!dbOn()) return void (await send(owner, NO_DB))
    const on = !(await getFlag('away'))
    await setFlag('away', on)
    return void (await send(owner, on ? 'Автоответ включён: клиентам пишу «не на связи».' : 'Автоответ выключен (остаётся только по рабочему времени).'))
  }

  if (!dbOn()) return void (await send(owner, NO_DB))

  if (cmd === '/orders') return ordersList(owner)
  if (cmd === '/order') return showOrder(owner, args[0] || '')
  if (cmd === '/stats') return stats(owner)
  if (cmd === '/reviews') return reviewsList(owner)

  if (cmd === '/promos') {
    const ps = await listPromos()
    if (!ps.length) return void (await send(owner, 'Промокодов нет. Создать: /promo КОД 10%'))
    for (const p of ps.slice(0, 20)) {
      const v = promoView(p)
      await send(owner, v.text, { reply_markup: v.kb })
    }
    return void (await send(owner, 'Новый промокод: /promo КОД 10% [макс] или /promo КОД 50 [макс]'))
  }

  // чёрный список: /ban 123456789 или /ban @ник (или реплаем на сообщение клиента: /ban)
  if (cmd === '/ban' || cmd === '/unban') {
    let arg = args[0] || ''
    if (!arg && m.reply_to_message?.text) arg = (m.reply_to_message.text.match(/клиент: (vk\d+|\d+)/) || [])[1] || ''
    if (!arg) return void (await send(owner, `Формат: ${cmd} 123456789 или ${cmd} @ник. Можно ответить реплаем на сообщение клиента.`))
    const key = /^(vk)?\d+$/.test(arg) ? banKeyId(arg) : banKeyUser(arg)
    if (cmd === '/ban') await ban(key)
    else await unban(key)
    await addLog('ban', `Бот: ${cmd === '/ban' ? 'бан' : 'разбан'} ${arg}`)
    return void (await send(owner, cmd === '/ban' ? `В чёрном списке: ${arg}. Бот его игнорирует, а заявки с сайта отклоняются.` : `Разбанен: ${arg}`))
  }
  if (cmd === '/bans') {
    const bs = await listBans()
    if (!bs.length) return void (await send(owner, 'Чёрный список пуст.'))
    for (const k of bs.slice(0, 30)) {
      await send(owner, `${k.replace(/^id:/, 'id ').replace(/^u:/, '@')}`, { reply_markup: { inline_keyboard: [[{ text: 'Разбанить', callback_data: `ub:${k}` }]] } })
    }
    return
  }

  // рассылка рекламы подписчикам (тем, кто нажал Start)
  if (cmd === '/subs') return void (await send(owner, `Подписчиков рассылки: ${await countSubs()}`))
  if (cmd === '/broadcast') {
    const n = await countSubs()
    if (!n) return void (await send(owner, 'Пока нет подписчиков: рассылка идёт тем, кто нажал Start в боте.'))
    await setTemp('bc:compose', '1', 3600)
    await delTemp('deliver').catch(() => {})
    return void (await send(owner, `Рассылка для ${n} подписчиков.\nПришли одним сообщением рекламу: текст, фото или видео с подписью. Покажу предпросмотр, и только потом отправлю.\nОтмена: /cancel`))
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
    return void (await send(owner, `Промокод ${code} создан: скидка ${type === 'percent' ? value + '%' : value + ' ₽'}${max ? ', не больше ' + max + ' использований' : ', без ограничения'}.`))
  }
}

// ----- промокоды с кнопками -----
function promoView(p: Promo & { used: number }) {
  const text = `${p.code} · ${p.type === 'percent' ? p.value + '%' : p.value + ' ₽'} · использован ${p.used}${p.max ? ' из ' + p.max : ''}\n${p.off ? 'Выключен' : 'Работает'}`
  return {
    text,
    kb: { inline_keyboard: [[{ text: p.off ? 'Включить' : 'Выключить', callback_data: `pt:${p.code}` }, { text: 'Удалить', callback_data: `pd:${p.code}` }]] },
  }
}

// ----- рассылка -----
async function bcPreview(owner: string, m: any) {
  await delTemp('bc:compose').catch(() => {})
  await setTemp('bc:draft', String(m.message_id), 3600)
  await send(owner, 'Так увидят подписчики. Отправляем?')
  await tgCall('copyMessage', { chat_id: owner, from_chat_id: owner, message_id: m.message_id })
  await send(owner, `Отправить ${await countSubs()} подписчикам?`, {
    reply_markup: { inline_keyboard: [[{ text: 'Отправить всем', callback_data: 'bc:go' }, { text: 'Отмена', callback_data: 'bc:no' }]] },
  })
}

type Job = { mid: number; ids: string[]; pos: number; ok: number; blocked: number; fail: number }

async function bcStart(owner: string) {
  const mid = Number(await getTemp('bc:draft').catch(() => null))
  if (!mid) return void (await send(owner, 'Черновика нет, начни заново: /broadcast'))
  const ids = (await listSubs()).filter((c) => c !== owner)
  if (!ids.length) return void (await send(owner, 'Подписчиков нет (кроме тебя).'))
  const job: Job = { mid, ids, pos: 0, ok: 0, blocked: 0, fail: 0 }
  await setTemp('bc:job', JSON.stringify(job), 7 * 86400)
  await delTemp('bc:draft').catch(() => {})
  await bcRun(owner)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Шлём порциями ~25 сообщений в секунду (лимит Telegram 30), до 40 секунд за вызов, дальше кнопка «Продолжить»
async function bcRun(owner: string) {
  if (await getTemp('bc:lock').catch(() => null)) return void (await send(owner, '⏳ Рассылка уже идёт, подожди минуту.'))
  const raw = await getTemp('bc:job').catch(() => null)
  if (!raw) return void (await send(owner, 'Активной рассылки нет.'))
  const job = JSON.parse(raw) as Job
  await setTemp('bc:lock', '1', 60)
  const t0 = Date.now()
  let slow = false
  while (job.pos < job.ids.length && Date.now() - t0 < 40000 && !slow) {
    const batch = job.ids.slice(job.pos, job.pos + 20)
    const res = await Promise.all(batch.map((id) => tgRaw('copyMessage', { chat_id: id, from_chat_id: owner, message_id: job.mid })))
    for (let i = 0; i < batch.length; i++) {
      if (res[i].ok) job.ok++
      else if (res[i].code === 403 || res[i].code === 400) {
        job.blocked++ // заблокировал бота или чата нет: убираем из подписчиков
        await unsubscribe(batch[i]).catch(() => {})
      } else job.fail++
      if (res[i].code === 429) slow = true
    }
    job.pos += batch.length
    await sleep(800)
  }
  await delTemp('bc:lock').catch(() => {})
  const done = job.pos >= job.ids.length
  if (done) await delTemp('bc:job').catch(() => {})
  else await setTemp('bc:job', JSON.stringify(job), 7 * 86400)
  const sum = `доставлено ${job.ok}, заблокировали бота ${job.blocked}, ошибок ${job.fail}`
  if (done) await send(owner, `Рассылка завершена: ${sum}.`)
  else await send(owner, `Отправлено ${job.pos} из ${job.ids.length} (${sum}).${slow ? ' Telegram притормозил отправку.' : ''}`, { reply_markup: { inline_keyboard: [[{ text: 'Продолжить', callback_data: 'bc:next' }]] } })
}

// ----- выдача сборки и отзывы -----
const reviewKb = (id: string, shown: boolean) => ({
  inline_keyboard: [[shown ? { text: 'Скрыть с сайта', callback_data: `rp:${id}:0` } : { text: 'Показать на сайте', callback_data: `rp:${id}:1` }]],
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
  const ok1 = await send(o.clientChat, `Твоя сборка по заявке №${id} готова! Ниже ссылка и инструкция.`)
  const ok2 = ok1 && (await toClient(o.clientChat, owner, m))
  if (!ok2) return void (await send(owner, 'Не удалось отправить (клиент мог заблокировать бота). Сообщение ещё ждёт, пришли заново или /cancel.'))
  await delTemp('deliver').catch(() => {})
  await patchOrder(id, { status: 'd', deliveredAt: Date.now() }).catch(() => {})
  await send(owner, `Заявка №${id}: сборка отправлена клиенту, статус «Готово», отзыв запрошен.`, await topicOf(id))
  await syncTopic(owner, id, 'd')
  if (isVk(o.clientChat)) await send(o.clientChat, 'Если всё понравилось, напиши слово «отзыв», и я помогу оставить отзыв.')
  else await send(o.clientChat, REVIEW_ASK, { reply_markup: starsKeyboard(id) })
}

// клиент нажал оценку
async function clientRate(cb: any, chatId: string, data: string) {
  const m = data.match(/^rv:([A-Z0-9]+):([1-5])$/)
  const free = m?.[1] === 'FREE'
  const o = m && !free && dbOn() ? await getOrder(m[1]).catch(() => null) : null
  if (!m || !dbOn() || (!free && (!o || o.clientChat !== chatId))) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id }))
  if (o?.reviewId) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Отзыв уже оставлен, спасибо!' }))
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
  const free = pend.id === 'FREE'
  let o = free ? null : await getOrder(pend.id).catch(() => null)
  await delTemp(`rv:${chatId}`).catch(() => {})
  if (!free && (!o || o.reviewId)) return
  if (free) {
    if (!(await once(`freerev:${chatId}`, 7 * 86400))) return void (await send(chatId, 'Ты уже оставлял отзыв на этой неделе, спасибо! Если хочешь поправить, напиши мастеру.'))
    // покупатель: есть оплаченная или выполненная заявка, тогда хороший отзыв сразу на сайт, иначе только после проверки
    const last = await getTemp(`lastord:${chatId}`).catch(() => null)
    const lo = last ? await getOrder(last).catch(() => null) : null
    const mine: Order[] = await listUserOrders(chatId, 10).catch(() => [] as Order[])
    o = [lo, ...mine].find((x): x is Order => !!x && (x.status === 'p' || x.status === 'd')) || null
  }
  const name = String(m.from?.first_name || 'Клиент').trim().slice(0, 30) || 'Клиент'
  const photos = await tgJson('getUserProfilePhotos', { user_id: m.from?.id, limit: 1 }).catch(() => null)
  const sizes = photos?.photos?.[0]
  const avatar: string | undefined = sizes?.length ? (sizes.find((s: any) => s.width >= 160) || sizes[sizes.length - 1]).file_id : undefined
  const clean = text.trim().slice(0, 600)
  const id = Math.random().toString(36).slice(2, 8).toUpperCase()
  const shown = pend.n >= 4 && clean.length >= 3 && (!free || !!o) // хорошие отзывы покупателей сразу на сайт, остальные ждут твоего решения
  await addLog('review', `Отзыв от ${name}: ${pend.n}★ ${o ? `по заявке №${o.id}` : 'без заказа'}`)
  await saveReview({ id, orderId: o?.id || '', chat: chatId, name, avatar, stars: pend.n, text: clean, shown, createdAt: Date.now() })
  if (o && !free) await patchOrder(o.id, { reviewId: id }).catch(() => {})
  await send(chatId, shown ? 'Спасибо за отзыв! Он появится на сайте.' : 'Спасибо за отзыв!')
  await send(owner, `Новый отзыв · ${o ? `заявка №${o.id}` : 'без заказа'}\n${name}: ${'★'.repeat(pend.n)}${'☆'.repeat(5 - pend.n)}\n\n${clean || '(только оценка)'}\n\n${shown ? 'Уже показан на сайте.' : 'На сайте скрыт, пока ты не нажмёшь кнопку.'}`, {
    reply_markup: clean ? reviewKb(id, shown) : undefined,
    ...(await topicOf(o?.id)),
  })
}

async function reviewsList(owner: string) {
  const rs = (await listReviews(10)).filter((r) => r.text)
  if (!rs.length) return void (await send(owner, 'Отзывов пока нет.'))
  for (const r of rs) {
    await send(owner, `${r.shown ? 'На сайте' : 'Скрыт'} · №${r.orderId || 'без заказа'}\n${r.name}: ${'★'.repeat(r.stars)}\n\n${r.text}`, { reply_markup: reviewKb(r.id, r.shown) })
  }
}

async function ordersList(owner: string) {
  const open = (await listOrders(300)).filter((o) => OPEN.includes(o.status))
  if (!open.length) return void (await send(owner, 'Открытых заявок нет'))
  const shown = open.slice(0, 25)
  const lines = shown.map((o) => `${STATUS[o.status].split(' ')[0]} №${o.id} · ${o.contact} · ${o.final} ₽ · ${ago(o.createdAt)} назад`)
  const rows: Array<Array<Record<string, string>>> = []
  for (let i = 0; i < shown.length; i += 3) rows.push(shown.slice(i, i + 3).map((o) => ({ text: `№${o.id}`, callback_data: `op:${o.id}` })))
  await send(owner, `Открытые заявки (${open.length}${open.length > shown.length ? ', показаны 25 последних' : ''}):\n\n${lines.join('\n')}\n\nНажми на номер, чтобы открыть заявку.`, { reply_markup: { inline_keyboard: rows } })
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
    `Статистика\n\nЗа 7 дней\n${block(7)}\n\nЗа 30 дней\n${block(30)}\n\nСейчас открыто: ${open.length} (новых ${by('n')}, в работе ${by('w')}, оплачено ${by('p')})`
  )
}

// ----- вход на сайт и промокоды клиента -----
const MENU_TEXT = 'Меню NELACOSTE WORK\n\nМои заказы и их статус, код для входа на сайт, промокод, конструктор сборки и связь с мастером. Команды: /myorders · /login · /review · /promo КОД · /stop'

function clientMenu() {
  const site = (process.env.SITE_URL || 'https://www.nelacostework.me').replace(/\/$/, '')
  return {
    inline_keyboard: [
      [{ text: 'Мои заказы', callback_data: 'cm:orders' }, { text: 'Код для входа', callback_data: 'cm:login' }],
      [{ text: 'Промокод', callback_data: 'cm:promo' }, { text: 'Конструктор', url: `${site}/build` }],
      [{ text: 'Написать мастеру', callback_data: 'cm:write' }, { text: 'Оставить отзыв', callback_data: 'cm:review' }],
      [{ text: 'Отписаться', callback_data: 'cm:stop' }],
    ],
  }
}

async function myOrders(chatId: string) {
  if (!dbOn()) return void (await send(chatId, 'Список заказов пока недоступен.'))
  const list: Order[] = await listUserOrders(chatId, 10).catch(() => [] as Order[])
  if (!list.length) return void (await send(chatId, 'Заказов пока нет. Собери сборку в конструкторе: https://www.nelacostework.me/builder/\nЕсли ты уже заказывал без входа, напиши мастеру, он привяжет заказ.'))
  const lines = list.map((o) => `${STATUS[o.status]} · №${o.id} · ${o.final} ₽ · ${ago(o.createdAt)} назад`)
  const unpaid = list.filter((o) => (o.status === 'n' || o.status === 'w') && !o.paidAt && o.final > 0).slice(0, 4)
  const kb = clientMenu()
  const pay = unpaid.map((o) => [{ text: `Оплатить №${o.id} · ${starsFor(o.final)} Stars`, callback_data: `cm:pay:${o.id}` }, ...(tonWallet() ? [{ text: 'TON', callback_data: `cm:ton:${o.id}` }] : [])])
  await send(chatId, `Твои заказы:\n\n${lines.join('\n')}\n\nВопрос по заказу: просто напиши сообщением.`, { reply_markup: { inline_keyboard: [...pay, ...kb.inline_keyboard] } })
}

// ----- оплата Telegram Stars -----
async function sendInvoice(o: Order): Promise<boolean> {
  if (!o.clientChat || isVk(o.clientChat) || o.final <= 0) return false
  return tgCall('sendInvoice', {
    chat_id: o.clientChat,
    title: `Сборка NELACOSTE WORK · №${o.id}`,
    description: `Оплата заявки №${o.id}: ${o.final} ₽ в звёздах Telegram.`,
    payload: `ord:${o.id}`,
    currency: 'XTR',
    prices: [{ label: `Заявка №${o.id}`, amount: starsFor(o.final) }],
  }).catch(() => false)
}

// Telegram спрашивает «можно принимать платёж?» (нужно ответить за 10 секунд)
async function preCheckout(q: any) {
  const id = String(q.invoice_payload || '').replace(/^ord:/, '')
  const o = dbOn() ? await getOrder(id).catch(() => null) : null
  let err = ''
  if (!o) err = 'Заявка не найдена.'
  else if (o.paidAt || o.status === 'p' || o.status === 'd') err = 'Эта заявка уже оплачена.'
  else if (o.status === 'x') err = 'Заявка отменена.'
  else if (q.currency !== 'XTR' || Number(q.total_amount) !== starsFor(o.final)) err = 'Сумма изменилась. Открой счёт заново из бота.'
  await tgCall('answerPreCheckoutQuery', err ? { pre_checkout_query_id: q.id, ok: false, error_message: err } : { pre_checkout_query_id: q.id, ok: true })
}

// Платёж прошёл
async function paid(m: any, owner: string) {
  const sp = m.successful_payment
  const id = String(sp.invoice_payload || '').replace(/^ord:/, '')
  const o = dbOn() ? await getOrder(id).catch(() => null) : null
  const payer = String(m.from?.id ?? m.chat?.id ?? '')
  if (o?.paidAt) return // повторное уведомление
  if (o) await patchOrder(id, { status: 'p', paidStars: sp.total_amount, paidAt: Date.now(), chargeId: sp.telegram_payment_charge_id, payerId: payer, clientChat: o.clientChat || payer })
  await addLog('pay', `Оплата Stars: заявка №${id}, ${sp.total_amount} Stars${o ? ', ' + o.final + ' ₽' : ''}`)
  await send(payer, `Оплата получена: ${sp.total_amount} Stars. Спасибо! Заявка №${id} оплачена, начинаю собирать сборку.`)
  await send(owner, `Оплачено · заявка №${id}\n${sp.total_amount} Stars (${o ? o.final + ' ₽' : '?'})${o ? '\nКонтакт: ' + o.contact : '\nЗаявки нет в базе, проверь /db.'}`, o ? { reply_markup: keyboard(o.contact, id, false), ...(await topicOf(id)) } : {})
  await syncTopic(owner, id, 'p')
}

async function clientMenuCb(cb: any, chatId: string, data: string) {
  await tgCall('answerCallbackQuery', { callback_query_id: cb.id })
  const act = data.slice(3)
  if (act.startsWith('pay:')) {
    const o = await getOrder(act.slice(4)).catch(() => null)
    if (!o || (o.clientChat !== chatId && o.tgId !== chatId)) return void (await send(chatId, 'Заявка не найдена.'))
    if (o.status === 'p' || o.status === 'd' || o.paidAt) return void (await send(chatId, 'Эта заявка уже оплачена. Спасибо!'))
    if (o.status === 'x') return void (await send(chatId, 'Эта заявка отменена.'))
    if (!(await once(`inv:${o.id}`, 10))) return
    const ok = await sendInvoice({ ...o, clientChat: chatId })
    if (!ok) await send(chatId, 'Не получилось выставить счёт. Попробуй ещё раз позже или напиши мастеру.')
    return
  }
  if (act.startsWith('ton:') || act.startsWith('tonchk:')) return tonPay(chatId, act, owner0())
  if (act === 'orders') return myOrders(chatId)
  if (act === 'review') return void (await send(chatId, 'Оцени работу, нажми от 1 до 5. Потом можно написать пару слов. Отзыв появится на сайте после проверки.', { reply_markup: starsKeyboard('FREE') }))
  if (act === 'login') return issueLoginCode({ from: cb.from }, chatId)
  if (act === 'promo') return void (await send(chatId, 'Отправь промокод так: /promo КОД\nОн привяжется к твоему аккаунту и применится на сайте сам.'))
  if (act === 'write') return void (await send(chatId, 'Напиши сообщением, что нужно, и я передам мастеру. Можно прикрепить фото или файл. (Не чаще раза в 15 секунд.)'))
  if (act === 'stop') {
    if (dbOn()) await unsubscribe(chatId).catch(() => {})
    return void (await send(chatId, 'Готово, рекламу больше не присылаю. Вернуть: /start'))
  }
}

async function issueLoginCode(m: any, chatId: string) {
  if (!dbOn()) return void (await send(chatId, 'Вход на сайт пока недоступен.'))
  if (!(await once(`login:${chatId}`, 15))) return void (await send(chatId, 'Ссылка для входа уже отправлена выше. Если нужна новая, подожди 15 секунд и нажми /login ещё раз.'))
  const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ').slice(0, 60) || 'Клиент'
  const ph = await tgJson('getUserProfilePhotos', { user_id: m.from?.id, limit: 1 }).catch(() => null)
  const photo = ph?.total_count ? '/api/myavatar' : undefined
  const user = { id: chatId, name, username: m.from?.username, photo }
  const code = await createLoginCode(user)
  const link = await createLoginLink(user)
  const site = (process.env.SITE_URL || 'https://www.nelacostework.me').replace(/\/$/, '')
  await send(chatId, `Нажми кнопку ниже: сайт откроется, и ты сразу будешь в своём аккаунте.\n\nЕсли открылось не в том браузере, введи на сайте код: ${code}\nСсылка и код одноразовые, действуют 5 минут. Никому их не пересылай.`, {
    reply_markup: { inline_keyboard: [[{ text: 'Войти на сайт', url: `${site}/api/auth/link?t=${link}` }]] },
  })
}

async function clientPromo(chatId: string, code: string) {
  if (!dbOn()) return void (await send(chatId, 'Промокоды пока недоступны.'))
  if ((await hit(`pcode:${chatId}`, 600)) > 10) return void (await send(chatId, 'Слишком много попыток. Попробуй через несколько минут.'))
  const r = await checkPromoFor(code, 1000, chatId).catch(() => null)
  if (!r || !r.ok) {
    const why = r && !r.ok && r.error === 'exhausted' ? 'Этот промокод уже закончился.' : r && !r.ok && r.error === 'used' ? 'Ты уже использовал этот промокод.' : 'Такого промокода нет.'
    return void (await send(chatId, why))
  }
  await setAcctPromo(chatId, r.code)
  await send(chatId, `Промокод ${r.code} активирован: ${r.label}.\nСкидка применится сама, когда будешь оформлять заказ на сайте. Войди туда командой /login и собери сборку.`)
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

  // отзыв без привязки к заказу: /review
  if (/^\/(review|отзыв)(@\w+)?$/i.test(text.trim())) return void (await send(chatId, 'Оцени работу, нажми от 1 до 5. Потом можно написать пару слов. Отзыв появится на сайте после проверки.', { reply_markup: starsKeyboard('FREE') }))

  // отписка от рекламной рассылки
  if (/^\/stop(@\w+)?$/i.test(text.trim())) {
    if (dbOn()) await unsubscribe(chatId).catch(() => {})
    return void (await send(chatId, 'Готово, рекламу больше не присылаю. Сообщения по заказам продолжат приходить. Вернуть рассылку: /start'))
  }

  // код для входа на сайт: /login или переход по ссылке бота с ?start=login
  if (/^\/login(@\w+)?$/i.test(text.trim()) || (start && start[1]?.toLowerCase() === 'login')) {
    if (start && dbOn()) await subscribe(chatId, who).catch(() => {})
    return issueLoginCode(m, chatId)
  }

  // экстренный выход со всех устройств на сайте
  if (/^\/(logout_all|logoutall)(@\w+)?$/i.test(text.trim())) {
    const n = dbOn() ? await endAllSessions(chatId).catch(() => 0) : 0
    return void (await send(chatId, n ? `Готово: на сайте завершено сессий — ${n}. Чтобы войти снова, нажми /login.` : 'Активных входов на сайте нет.'))
  }

  // меню и справка для всех клиентов
  if (/^\/(menu|help|меню)(@\w+)?$/i.test(text.trim())) return void (await send(chatId, MENU_TEXT, { reply_markup: clientMenu() }))
  if (/^\/(myorders|orders|status)(@\w+)?$/i.test(text.trim())) return myOrders(chatId)

  // промокод клиента: «/promo КОД» или «промокод КОД». Привязывается к аккаунту и применится на сайте сам
  const pm = text.trim().match(/^(?:\/promo(?:@\w+)?|промокод)\s+([A-Za-z0-9_-]{3,20})$/i)
  if (pm) return clientPromo(chatId, pm[1])

  // повторные /start чаще раза в 15 секунд игнорируем
  if (start && !(await once(`start:${chatId}`, 15))) return

  // нажал Start: попадает в список рассылки
  if (start && dbOn()) await subscribe(chatId, who).catch(() => {})

  if (start) {
    const id = start[1]?.toUpperCase()
    if (!id) {
      return void (await send(chatId, 'Привет! Это бот NELACOSTE WORK. Оформи заявку в конструкторе на сайте, и сборка придёт сюда.\nhttps://www.nelacostework.me/\n\nВход на сайт: /login. Промокод: /promo КОД.\nИногда буду присылать новости и скидки. Отписаться: /stop', { reply_markup: clientMenu() }))
    }
    let o: Order | null = null
    if (dbOn()) o = await patchOrder(id, { clientChat: chatId }).catch(() => null)
    const payKb = o && o.final > 0 && !o.paidAt ? { inline_keyboard: [[{ text: `Оплатить ${starsFor(o.final)} Stars (${o.final} ₽)`, callback_data: `cm:pay:${id}` }], ...(tonWallet() ? [[{ text: 'Оплатить в TON', callback_data: `cm:ton:${id}` }]] : [])] } : undefined
    await send(chatId, `Заявка №${id} принята. Сюда в этот чат придёт твоя сборка, когда она будет готова. Если есть вопросы, просто напиши сообщением.\n\nМожно сразу оплатить звёздами Telegram кнопкой ниже, либо договориться с мастером об оплате по-другому.\n\nИногда присылаю новости и скидки, отписаться: /stop`, payKb ? { reply_markup: payKb } : {})
    const info = o ? `\nК оплате: ${o.final} ₽ · ${STATUS[o.status]}` : ''
    const inTopic = await topicOf(id)
    if (dbOn()) await setTemp(`lastord:${chatId}`, id, 90 * 86400).catch(() => {})
    await send(owner, `Клиент подключился · заявка №${id}\nклиент: ${chatId}\n${who}${info}\n\n${inTopic.message_thread_id ? 'Пиши сюда в тему: всё, что ты напишешь, бот перешлёт клиенту. Сообщение с точки в начале останется заметкой.' : 'Ответь (Reply) на это сообщение файлом, архивом или ссылкой — бот перешлёт всё клиенту.'}`, {
      reply_markup: clientKeyboard(m.from?.username),
      ...inTopic,
    })
    return
  }

  // антиспам: не чаще 1 сообщения в 15 секунд. Остальные не пересылаются тебе.
  // Если спамят дальше (больше 6 попыток за минуту), клиент заглушается на 10 минут.
  if (!(await once(`msg:${chatId}`, 15))) {
    let muted = false
    if (dbOn()) {
      const strikes = await hit(`flood:${chatId}`, 60).catch(() => 0)
      if (strikes > 6) {
        await setTemp(`mute:${chatId}`, '1', 600).catch(() => {})
        muted = true
        if (strikes === 7) await send(chatId, 'Слишком много сообщений. Бот не будет отвечать 10 минут.')
      }
    }
    if (!muted && (await once(`slow:${chatId}`, 15))) await send(chatId, '⏳ Не так быстро: можно писать раз в 15 секунд. Подожди немного и отправь снова.')
    return
  }

  // любое другое сообщение → тебе
  // если у клиента есть заявка с темой, сообщение идёт в эту тему (сначала берём открытую)
  let tOpts: { message_thread_id?: number } = {}
  let tOrder = ''
  if (dbOn()) {
    const list: Order[] = await listUserOrders(chatId, 10).catch(() => [] as Order[])
    const last = await getTemp(`lastord:${chatId}`).catch(() => null)
    const lo = last ? await getOrder(last).catch(() => null) : null
    if (lo && !list.some((x) => x.id === lo.id)) list.unshift(lo)
    for (const o of [...list.filter((x) => x.status !== 'd' && x.status !== 'x'), ...list]) {
      const t = await topicOf(o.id)
      if (t.message_thread_id) { tOpts = t; tOrder = o.id; break }
    }
  }
  const head = `Сообщение от клиента${tOrder ? ` · заявка №${tOrder}` : ''}\nклиент: ${chatId}\n${who}\n${tOpts.message_thread_id ? '(отвечай прямо в теме)' : '(ответь реплаем на это сообщение)'}`
  if (text) await send(owner, `${head}\n\n${text}`, { reply_markup: clientKeyboard(m.from?.username), ...tOpts })
  else {
    await copyToOwner(owner, chatId, m.message_id, tOpts.message_thread_id)
    await send(owner, head, { reply_markup: clientKeyboard(m.from?.username), ...tOpts })
  }

  // автоответ: «не на связи» (вручную /away или вне рабочего времени) раз в 6 часов, иначе короткое «получил»
  const away = (await getFlag('away').catch(() => false)) || !isWorkingNow()
  if (away) {
    if (await once(`away:${chatId}`, 6 * 3600)) await send(chatId, AWAY_TEXT)
  } else if (await once(`busy:${chatId}`, 3600)) {
    await send(chatId, BUSY_TEXT)
  }
}

// ----- оплата в TON -----
const owner0 = () => String(process.env.TG_CHAT_ID)
async function tonPay(chatId: string, act: string, owner: string) {
  const check = act.startsWith('tonchk:')
  const id = act.slice(check ? 7 : 4)
  const o = await getOrder(id).catch(() => null)
  if (!o || (o.clientChat !== chatId && o.tgId !== chatId)) return void (await send(chatId, 'Заявка не найдена.'))
  if (o.status === 'p' || o.status === 'd' || o.paidAt) return void (await send(chatId, 'Эта заявка уже оплачена. Спасибо!'))
  if (o.status === 'x') return void (await send(chatId, 'Эта заявка отменена.'))
  const wallet = tonWallet()
  if (!wallet) return void (await send(chatId, 'Оплата в TON пока не подключена. Выбери Stars или напиши мастеру.'))
  const comment = tonComment(o.id)
  // сумму фиксируем при первом показе на 3 часа, чтобы курс не гулял между «оплатил» и проверкой
  let rec: { nano: number; t: number } | null = null
  try { rec = JSON.parse((await getTemp(`ton:${o.id}`)) || 'null') } catch { rec = null }
  if (!rec) {
    const rate = await tonRubRate()
    if (!rate) return void (await send(chatId, 'Не получилось узнать курс TON. Попробуй чуть позже или оплати Stars.'))
    const ton = Math.ceil((o.final / rate) * 100) / 100 // до сотых TON
    rec = { nano: Math.round(ton * 1e9), t: Date.now() }
    await setTemp(`ton:${o.id}`, JSON.stringify(rec), 3 * 3600)
  }
  if (!check) {
    const kb = { inline_keyboard: [[{ text: 'Я оплатил, проверить', callback_data: `cm:tonchk:${o.id}` }]] }
    return void (await send(chatId, `Оплата в TON · заявка №${o.id}\n\nСумма: ${(rec.nano / 1e9).toFixed(2)} TON (${o.final} ₽ по текущему курсу)\nАдрес:\n${wallet}\nКомментарий (обязательно, без него не увижу платёж):\n${comment}\n\nПереведи ровно с этим комментарием, затем нажми кнопку. Сумма и курс зафиксированы на 3 часа.`, { reply_markup: kb }))
  }
  const hit = await findTonPayment(comment, Math.floor(rec.nano * 0.97), o.createdAt)
  if (!hit) return void (await send(chatId, 'Платёж пока не вижу. Сети нужно до минуты, подожди и нажми ещё раз. Проверь, что комментарий и сумма те же.', { reply_markup: { inline_keyboard: [[{ text: 'Проверить ещё раз', callback_data: `cm:tonchk:${o.id}` }]] } }))
  if (!(await once(`tonpaid:${o.id}`, 3600))) return
  await patchOrder(o.id, { status: 'p', paidTon: hit.nano, paidAt: Date.now(), payerId: chatId, clientChat: o.clientChat || chatId })
  await addLog('pay', `Оплата TON: заявка №${o.id}, ${(hit.nano / 1e9).toFixed(2)} TON, ${o.final} ₽`)
  await send(chatId, `Оплата получена: ${(hit.nano / 1e9).toFixed(2)} TON. Спасибо! Заявка №${o.id} оплачена, начинаю собирать сборку.`)
  await send(owner, `Оплачено в TON · заявка №${o.id}\n${(hit.nano / 1e9).toFixed(2)} TON (${o.final} ₽)\nКонтакт: ${o.contact}${hit.hash ? '\ntx: ' + hit.hash : ''}`, { reply_markup: keyboard(o.contact, o.id, false), ...(await topicOf(o.id)) })
  await syncTopic(owner, o.id, 'p')
}

// ----- логин и пароль: подтверждение в боте -----
async function finishRegistration(m: any, chatId: string, token: string) {
  const p = await takePending(token)
  if (!p) return void (await send(chatId, 'Ссылка для регистрации устарела. Начни заново на сайте.'))
  const ex = await loginOf(chatId)
  const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ').slice(0, 60) || p.login
  if (ex) {
    await setChallenge(token, { uid: chatId, name, status: 'no', why: 'У этого Telegram уже есть аккаунт с паролем.' })
    return void (await send(chatId, `У тебя уже есть аккаунт с логином ${ex}. Забыл пароль? Нажми /resetpass`))
  }
  if (await getCred(p.login)) {
    await setChallenge(token, { uid: chatId, name, status: 'no', why: 'Логин уже занят.' })
    return void (await send(chatId, 'Этот логин уже занят, выбери другой на сайте.'))
  }
  await setCred(chatId, p.login, p.hash)
  await subscribe(chatId, name).catch(() => {})
  await setChallenge(token, { uid: chatId, name: p.login, username: m.from?.username, status: 'ok' })
  await send(chatId, `✅ Аккаунт создан. Логин: ${p.login}\nСайт откроется уже с твоим входом. Если регистрировался не ты, напиши /logout_all и /resetpass.`)
}

async function loginDecision(cb: any, chatId: string, data: string) {
  const [, act, id] = data.split(':')
  const c = await getChallenge(id)
  if (!c || c.uid !== chatId || c.status !== 'wait') {
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: 'Запрос устарел' })
    return
  }
  if (act === 'ok') await setChallenge(id, { ...c, status: 'ok' }, 60)
  else {
    await setChallenge(id, { ...c, status: 'no', why: 'Вход отклонён в боте.' }, 60)
    await send(chatId, 'Вход отклонён. Если пароль знает кто-то посторонний — смени его: /resetpass')
  }
  await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: act === 'ok' ? 'Вход подтверждён' : 'Отклонено' })
  await tgCall('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {})
}

async function resetPassword(chatId: string) {
  const login = await loginOf(chatId)
  if (!login) return void (await send(chatId, 'У этого аккаунта нет пароля. Создай логин и пароль на сайте: Войти → Регистрация.'))
  if (!(await once(`reset:${chatId}`, 30))) return void (await send(chatId, 'Ссылка уже отправлена выше. Новую можно через 30 секунд.'))
  const t = await createReset(chatId)
  const site = (process.env.SITE_URL || 'https://www.nelacostework.me').replace(/\/$/, '')
  await send(chatId, `Сброс пароля для «${login}». Ссылка одноразовая, действует 10 минут. Никому её не пересылай.`, { reply_markup: { inline_keyboard: [[{ text: 'Задать новый пароль', url: `${site}/?reset=${t}` }]] } })
}
