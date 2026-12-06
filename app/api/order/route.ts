import { NextResponse } from 'next/server'
import { addLog, banKeyId, banKeyUser, checkPromoFor, dbOn, hit, isBanned, markPromoUsed, once, saveOrder, setOrderTopic, usePromo } from '@/lib/server/db'
import { fixTotalLine, priceFromText } from '@/lib/server/pricing'
import { readSession } from '@/lib/server/session'
import { createOrderTopic, keyboard, tgCall } from '@/lib/server/telegram'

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

  let body: { text?: unknown; contact?: unknown; hp?: unknown; promo?: unknown; total?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 })
  }
  if (body.hp) return NextResponse.json({ ok: true, id: '0000', bot: '' }) // ловушка для ботов: тихо игнорируем

  let text = typeof body.text === 'string' ? body.text.trim() : ''
  const contact = typeof body.contact === 'string' ? body.contact.trim() : ''
  const clientTotal = Math.max(0, Math.min(100000, Math.round(Number(body.total) || 0)))
  if (text.length < 20 || text.length > 3500 || contact.length < 3 || contact.length > 200) {
    return NextResponse.json({ ok: false, error: 'bad_request' }, { status: 400 })
  }

  // Цену считает сервер по выбранным допам; число из браузера только сверяем
  const total = priceFromText(text).total
  text = fixTotalLine(text, total)

  // Антиспам. Пустая заявка: нет заголовка конструктора или не выбран цвет
  if (!/Заказ (сборки|HUD)/.test(text) || /^Цвет:\s*[—-]?\s*$/m.test(text)) {
    return NextResponse.json({ ok: false, error: 'empty' }, { status: 400 })
  }
  const me = await readSession(req)
  if (dbOn()) {
    try {
      // чёрный список: по Telegram id (если вошёл через Telegram) и по нику из контакта
      if (await isBanned([me ? banKeyId(me.id) : '', banKeyUser(contact)])) {
        return NextResponse.json({ ok: false, error: 'banned' }, { status: 403 })
      }
      // точный повтор той же заявки в течение 30 минут
      const sig = Buffer.from(contact.toLowerCase() + '|' + text).toString('base64').slice(-40)
      if (!(await once(`dup:${sig}`, 1800))) return NextResponse.json({ ok: false, error: 'duplicate' }, { status: 429 })
      // не больше 4 заявок в час с одного контакта или аккаунта
      const who = me ? `t${me.id}` : `c${banKeyUser(contact)}`
      if ((await hit(`order:${who}`, 3600)) > 4) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    } catch {
      /* база недоступна: пропускаем эти проверки, остальная защита работает */
    }
  }

  const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
  if (limited(ip)) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })

  // Промокод проверяется на сервере: скидку считаем сами, а не берём из браузера
  let discount = 0
  let promo = ''
  const promoIn = typeof body.promo === 'string' ? body.promo.trim() : ''
  if (promoIn) {
    if (!dbOn()) return NextResponse.json({ ok: false, error: 'bad_promo' }, { status: 400 })
    try {
      const r = await checkPromoFor(promoIn, total, me?.id)
      if (!r.ok) return NextResponse.json({ ok: false, error: 'bad_promo' }, { status: 400 })
      discount = r.discount
      promo = r.code
    } catch {
      return NextResponse.json({ ok: false, error: 'bad_promo' }, { status: 400 })
    }
  }
  const final = Math.max(0, total - discount)

  const id = Date.now().toString(36).slice(-4).toUpperCase() + Math.floor(Math.random() * 90 + 10)
  let money = ''
  if (promo) money = `\n\nПромокод ${promo}: −${discount} ₽\nК оплате: ${final} ₽ (было ${total} ₽)`
  else if (total) money = `\n\nК оплате: ${total} ₽`
  // Сначала сохраняем в базу, чтобы в сообщении показать, если сохранение не удалось
  let dbNote = clientTotal && clientTotal !== total ? `\n\nЦена в браузере была ${clientTotal} ₽, пересчитано сервером: ${total} ₽` : ''
  if (dbOn()) {
    try {
      const now = Date.now()
      await addLog('order', `Новая заявка ${id}: ${contact}, ${final} ₽${promo ? ', промокод ' + promo : ''}${me ? ', вошёл как ' + me.name : ''}`)
      await saveOrder({ id, text: `${text}${money}`, contact, total, discount, final, promo: promo || undefined, status: 'n', createdAt: now, updatedAt: now, tgId: me?.id, clientChat: me?.id })
      if (promo) {
        await usePromo(promo)
        if (me) await markPromoUsed(promo, me.id)
      }
    } catch (e) {
      console.error('saveOrder failed', e)
      dbNote = `\n\nВ базу не сохранилось: ${(e as Error).message}`
    }
  } else {
    dbNote = '\n\nБаза не подключена: заявка не сохранена, кнопка «Отправить сборку» работать не будет.'
  }

  const login = me ? `\n\nВошёл через Telegram: ${me.name}${me.username ? ' @' + me.username : ''} · id ${me.id}` : ''
  const message = `🆕 Новая заявка №${id}\n\n${text}${money}${login}${dbNote}`
  // своя тема под каждую заявку (если группа с включёнными темами)
  let thread: number | undefined
  if (dbOn()) {
    thread = await createOrderTopic(chat, `№${id} · ${contact} · ${final} ₽`)
    if (thread) await setOrderTopic(id, thread).catch(() => {})
  }
  const payload = { chat_id: chat, text: message, disable_web_page_preview: true, reply_markup: keyboard(contact, id) }
  let ok = await tgCall('sendMessage', thread ? { ...payload, message_thread_id: thread } : payload).catch(() => false)
  if (!ok && thread) ok = await tgCall('sendMessage', payload).catch(() => false) // тему могли удалить
  if (!ok) return NextResponse.json({ ok: false, error: 'telegram_failed' }, { status: 502 })

  return NextResponse.json({ ok: true, id, bot: process.env.TG_BOT_USERNAME || '' })
}
