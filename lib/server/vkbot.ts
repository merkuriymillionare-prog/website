import { addLog, banKeyId, createLoginCode, createLoginLink, dbOn, delTemp, getOrder, getOrderTopic, getTemp, hit, isBanned, listUserOrders, once, patchOrder, saveReview, setTemp, type Order } from '@/lib/server/db'
import { STATUS, tgCall } from '@/lib/server/telegram'
import { endAllSessions } from '@/lib/server/session'
import { vkSend, vkUser } from '@/lib/server/vk'

// Бот сообщества VK: те же возможности, что у Telegram-бота, но без оплаты звёздами.
// Переписка с мастером идёт через Telegram-группу владельца (тема заявки), ответ мастера уходит клиенту в VK.

const MENU =
  'Это бот NELACOSTE WORK. Я собираю сборки и HUD для CRMP.\n\nНапиши одним словом:\n«заказы» (мои заявки и статус)\n«вход» (код для входа на сайт)\n«отзыв» (оценить работу)\n\nИли просто опиши, что нужно, и я передам мастеру. Заказать сборку: https://www.nelacostework.me/build'

const ago = (t: number) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60000))
  return m < 60 ? `${m} мин` : m < 1440 ? `${Math.round(m / 60)} ч` : `${Math.round(m / 1440)} дн`
}

// вложения клиента отдаём мастеру ссылками
function attachText(msg: any): string {
  const out: string[] = []
  for (const a of msg.attachments || []) {
    if (a.type === 'photo') {
      const s = [...(a.photo?.sizes || [])].sort((x: any, y: any) => y.width - x.width)[0]
      if (s?.url) out.push(`Фото: ${s.url}`)
    } else if (a.type === 'doc' && a.doc?.url) out.push(`Файл ${a.doc.title || ''}: ${a.doc.url}`)
    else if (a.type) out.push(`Вложение (${a.type}), открой в VK`)
  }
  return out.join('\n')
}

async function toOwner(text: string, orderId: string | undefined, vkId: string) {
  const owner = process.env.TG_CHAT_ID
  if (!owner) return
  const th = orderId ? await getOrderTopic(orderId).catch(() => undefined) : undefined
  const payload = { chat_id: owner, text, disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: 'Профиль VK', url: `https://vk.com/id${vkId}` }]] } }
  if (th && (await tgCall('sendMessage', { ...payload, message_thread_id: th }))) return
  await tgCall('sendMessage', payload)
}

export async function handleVkMessage(msg: any) {
  const uid = String(msg?.from_id || '')
  if (!/^\d+$/.test(uid) || Number(uid) <= 0) return
  const chat = `vk${uid}`
  const text = String(msg.text || '').trim()
  const low = text.toLowerCase().replace(/^\//, '')
  if (!dbOn()) return void (await vkSend(chat, 'Бот сейчас недоступен, попробуй позже или напиши мастеру в Telegram.'))
  if (await isBanned([banKeyId(chat)]).catch(() => false)) return
  if ((await hit(`vkrl:${uid}`, 60)) > 30) return

  // 1) идёт оформление отзыва
  const raw = await getTemp(`vkrv:${uid}`).catch(() => null)
  if (raw) {
    const st = JSON.parse(raw) as { n?: number }
    if (low === 'отмена') {
      await delTemp(`vkrv:${uid}`).catch(() => {})
      return void (await vkSend(chat, 'Хорошо, отменил.'))
    }
    if (!st.n) {
      if (/^[1-5]$/.test(low)) {
        await setTemp(`vkrv:${uid}`, JSON.stringify({ n: Number(low) }), 7 * 86400)
        return void (await vkSend(chat, `Оценка: ${'★'.repeat(Number(low))}\nНапиши пару слов одним сообщением или отправь «пропустить».`))
      }
      return void (await vkSend(chat, 'Отправь цифру от 1 до 5 или «отмена».'))
    }
    await delTemp(`vkrv:${uid}`).catch(() => {})
    return saveVkReview(chat, uid, st.n, low === 'пропустить' ? '' : text)
  }

  // 2) ссылка с заявки: vk.com/write-ID?ref=НОМЕР, или «заявка НОМЕР»
  const refId = String(msg.ref || (low.match(/^(?:заявка|start|начать)\s+([a-z0-9]{4,10})$/i) || [])[1] || '').toUpperCase()
  if (/^[A-Z0-9]{4,10}$/.test(refId)) {
    const o = await patchOrder(refId, { clientChat: chat }).catch(() => null)
    if (o) {
      await setTemp(`lastord:${chat}`, refId, 90 * 86400).catch(() => {})
      await vkSend(chat, `Заявка №${refId} принята. Сюда придёт готовая сборка. Статус: «заказы». Вопросы пиши сообщением.\n\nК оплате ${o.final} ₽. Оплата в этом чате пока не подключена: мастер напишет, как удобнее, либо оплати звёздами или в TON в Telegram-боте.`)
      const who = (await vkUser(uid)).name
      await toOwner(`Клиент подключился из VK · заявка №${refId}\nклиент: ${chat}\n${who}\nК оплате: ${o.final} ₽ · ${STATUS[o.status]}\n\nПиши в эту тему (или Reply на сообщение), бот перешлёт текст клиенту в VK. Файлы в VK бот не передаёт, отправляй ссылкой.`, refId, uid)
      return
    }
  }

  if (!text && !(msg.attachments || []).length) return

  // 3) команды
  if (['отзыв', 'review'].includes(low)) {
    await setTemp(`vkrv:${uid}`, '{}', 7 * 86400)
    return void (await vkSend(chat, 'Оцени работу: отправь цифру от 1 до 5. Отзыв появится на сайте после проверки. Отмена: «отмена».'))
  }
  if (['заказы', 'мои заказы', 'orders', 'myorders', 'статус'].includes(low)) {
    const list: Order[] = await listUserOrders(chat, 10).catch(() => [] as Order[])
    const last = await getTemp(`lastord:${chat}`).catch(() => null)
    const lo = last ? await getOrder(last).catch(() => null) : null
    if (lo && !list.some((x) => x.id === lo.id)) list.unshift(lo)
    if (!list.length) return void (await vkSend(chat, 'Заказов пока нет. Собери сборку: https://www.nelacostework.me/build'))
    return void (await vkSend(chat, list.map((o) => `№${o.id} · ${STATUS[o.status]} · ${o.final} ₽ · ${ago(o.createdAt)} назад`).join('\n')))
  }
  if (['выйти везде', 'выход', 'logout'].includes(low)) {
    const n = await endAllSessions(chat).catch(() => 0)
    return void (await vkSend(chat, n ? `Готово: на сайте завершено сессий — ${n}. Чтобы войти снова, напиши «вход».` : 'Активных входов на сайте нет.'))
  }
  if (['вход', 'код', 'login', 'войти'].includes(low)) {
    if (!(await once(`vklogin:${uid}`, 15))) return void (await vkSend(chat, 'Код уже отправлен выше. Подожди 15 секунд, если нужен новый.'))
    const u = await vkUser(uid)
    const user = { id: chat, name: u.name, photo: u.photo }
    const code = await createLoginCode(user)
    const link = await createLoginLink(user)
    const site = (process.env.SITE_URL || 'https://www.nelacostework.me').replace(/\/$/, '')
    return void (await vkSend(chat, `Вход на сайт: ${site}/api/auth/link?t=${link}\n\nЕсли ссылка не открывается, введи на сайте код: ${code}\nСсылка и код одноразовые, 5 минут. Никому их не пересылай.`))
  }
  if (['меню', 'помощь', 'help', 'start', 'начать', 'привет', 'здравствуйте', 'добрый день'].includes(low)) return void (await vkSend(chat, MENU))

  // 4) обычное сообщение: передаём мастеру в тему последней заявки
  let orderId: string | undefined
  const last = await getTemp(`lastord:${chat}`).catch(() => null)
  if (last) orderId = last
  else {
    const l: Order[] = await listUserOrders(chat, 1).catch(() => [] as Order[])
    orderId = l[0]?.id
  }
  const who = (await vkUser(uid)).name
  const att = attachText(msg)
  await toOwner(`Сообщение от клиента VK${orderId ? ` · заявка №${orderId}` : ''}\nклиент: ${chat}\n${who}\n\n${[text, att].filter(Boolean).join('\n')}`, orderId, uid)
  if (await once(`vkack:${uid}`, 60)) await vkSend(chat, 'Передал мастеру, ответ придёт сюда.')
}

async function saveVkReview(chat: string, uid: string, n: number, text: string) {
  if (!(await once(`freerev:${chat}`, 7 * 86400))) return void (await vkSend(chat, 'Ты уже оставлял отзыв на этой неделе, спасибо!'))
  const u = await vkUser(uid)
  const clean = text.trim().slice(0, 600)
  const last = await getTemp(`lastord:${chat}`).catch(() => null)
  const lo = last ? await getOrder(last).catch(() => null) : null
  const mine: Order[] = await listUserOrders(chat, 10).catch(() => [] as Order[])
  const o = [lo, ...mine].find((x): x is Order => !!x && (x.status === 'p' || x.status === 'd')) || null
  const id = Math.random().toString(36).slice(2, 8).toUpperCase()
  const shown = n >= 4 && clean.length >= 3 && !!o
  await saveReview({ id, orderId: o?.id || '', chat, name: u.name.slice(0, 30), avatar: u.photo, stars: n, text: clean, shown, createdAt: Date.now() })
  await addLog('review', `Отзыв из VK от ${u.name}: ${n}★ ${o ? `по заявке №${o.id}` : 'без заказа'}`)
  await vkSend(chat, shown ? 'Спасибо за отзыв! Он появится на сайте.' : 'Спасибо за отзыв!')
  const owner = process.env.TG_CHAT_ID
  if (owner)
    await tgCall('sendMessage', {
      chat_id: owner,
      text: `Новый отзыв из VK · ${o ? `заявка №${o.id}` : 'без заказа'}\n${u.name}: ${'★'.repeat(n)}${'☆'.repeat(5 - n)}\n\n${clean || '(только оценка)'}\n\n${shown ? 'Уже показан на сайте.' : 'На сайте скрыт, пока не одобришь (команда /reviews).'}`,
      reply_markup: { inline_keyboard: [[{ text: 'Профиль VK', url: `https://vk.com/id${uid}` }]] },
    })
}
