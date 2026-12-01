import { NextResponse, type NextRequest } from 'next/server'
import { guard } from '@/lib/server/guard'
import {
  addLog, ban, banKeyId, countSubs, countUsers, dbOn, getUser, isBanned, listLogs, listUsers, unban, delPost, delPromo, getPost, getPromo, listPosts, postStats, savePost, type Post, getReview, listBans, listOrders, listPromos, listReviews, patchOrder, saveReview, setPromo,
  type OrderStatus,
} from '@/lib/server/db'
import { CLIENT_MSG, tgCall } from '@/lib/server/telegram'

export const dynamic = 'force-dynamic'

// Данные для вкладок «Заявки», «Отзывы из бота», «Промокоды» в админке (нужна подключённая база).
export async function GET(req: NextRequest) {
  const bad = guard(req)
  if (bad) return bad
  if (!dbOn()) return NextResponse.json({ db: false, orders: [], reviews: [], promos: [], posts: [], users: [], logs: [], stats: null })
  try {
    const [orders, reviews, promos, subs, bans, rawPosts, rawUsers, logs, usersTotal] = await Promise.all([listOrders(300), listReviews(100), listPromos(), countSubs(), listBans(), listPosts(100), listUsers(300), listLogs(300), countUsers()])
    const users = rawUsers.map((u) => {
      const mine = orders.filter((o) => o.tgId === u.id || o.clientChat === u.id)
      return { ...u, orders: mine.length, spent: mine.filter((o) => o.status === 'p' || o.status === 'd').reduce((s, o) => s + o.final, 0), banned: bans.includes(banKeyId(u.id)) }
    })
    const posts = await Promise.all(rawPosts.map(async (p) => ({ ...p, ...(await postStats(p.id, '')) })))
    const done = orders.filter((o) => o.status === 'd')
    const stats = {
      orders: orders.length,
      open: orders.filter((o) => ['n', 'w', 'p'].includes(o.status)).length,
      done: done.length,
      revenue: done.reduce((s, o) => s + o.final, 0),
      subs,
      bans: bans.length,
      users: usersTotal,
    }
    return NextResponse.json({ db: true, orders, reviews, promos, posts, users, logs, stats })
  } catch (e) {
    return NextResponse.json({ error: `Ошибка базы: ${(e as Error).message}` }, { status: 500 })
  }
}

// Действия: статус заявки, показ отзыва, создание/выключение/удаление промокода
export async function POST(req: NextRequest) {
  const bad = guard(req, true)
  if (bad) return bad
  if (!dbOn()) return NextResponse.json({ error: 'База не подключена.' }, { status: 503 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const str = (v: unknown, n = 40) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
  try {
    if (b.a === 'status') {
      const st = str(b.status, 1) as OrderStatus
      if (!['n', 'w', 'p', 'd', 'x'].includes(st)) return NextResponse.json({ error: 'Неверный статус.' }, { status: 400 })
      const o = await patchOrder(str(b.id, 12).toUpperCase(), { status: st, updatedAt: Date.now() })
      if (!o) return NextResponse.json({ error: 'Заявка не найдена.' }, { status: 404 })
      await addLog('status', `Админка: заявка №${o.id} → ${st}`)
      let notified = false
      if (o.clientChat && CLIENT_MSG[st]) notified = await tgCall('sendMessage', { chat_id: o.clientChat, text: CLIENT_MSG[st] }).catch(() => false)
      return NextResponse.json({ ok: true, order: o, notified })
    }
    if (b.a === 'post_save') {
      const text = str(b.text, 4000)
      const image = str(b.image, 80)
      if (!text && !image) return NextResponse.json({ error: 'Пост пустой: добавь текст или картинку.' }, { status: 400 })
      if (image && !/^\/api\/post-img\/[a-f0-9]{10,20}$/.test(image)) return NextResponse.json({ error: 'Неверная картинка.' }, { status: 400 })
      const old = b.id ? await getPost(str(b.id, 16)) : null
      const now = Date.now()
      const post: Post = { id: old?.id ?? now.toString(36) + Math.floor(Math.random() * 36 * 36).toString(36), text, image: image || undefined, pinned: Boolean(b.pinned), createdAt: old?.createdAt ?? now, updatedAt: now }
      await savePost(post)
      await addLog('post', `${old ? 'Правка' : 'Новый пост'} в ленте: ${post.text.slice(0, 60) || '(картинка)'}`)
      return NextResponse.json({ ok: true, id: post.id })
    }
    if (b.a === 'post_del') {
      await delPost(str(b.id, 16))
      await addLog('post', `Пост удалён (${str(b.id, 16)})`)
      return NextResponse.json({ ok: true })
    }
    if (b.a === 'review') {
      const r = await getReview(str(b.id, 20))
      if (!r) return NextResponse.json({ error: 'Отзыв не найден.' }, { status: 404 })
      r.shown = Boolean(b.shown)
      await saveReview(r)
      await addLog('review', `Отзыв ${r.id} ${r.shown ? 'показан' : 'скрыт'} (${r.name})`)
      return NextResponse.json({ ok: true })
    }
    if (b.a === 'user_ban') {
      const id = str(b.id, 20)
      if (!/^\d{3,15}$/.test(id)) return NextResponse.json({ error: 'Неверный id.' }, { status: 400 })
      const u = await getUser(id)
      if (b.banned) await ban(banKeyId(id))
      else await unban(banKeyId(id))
      await addLog('ban', `Админка: ${b.banned ? 'бан' : 'разбан'} ${u?.name ?? id} (id ${id})`)
      return NextResponse.json({ ok: true, banned: Boolean(b.banned), was: await isBanned([banKeyId(id)]) })
    }
    const code = str(b.code, 20).toUpperCase()
    if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return NextResponse.json({ error: 'Код: 3–20 символов, латиница, цифры, - и _.' }, { status: 400 })
    if (b.a === 'promo_add') {
      const type = b.type === 'fixed' ? 'fixed' : 'percent'
      const value = Math.round(Number(b.value))
      const max = Math.max(0, Math.round(Number(b.max) || 0))
      if (!(value >= 1) || (type === 'percent' && value > 100) || value > 100000) return NextResponse.json({ error: 'Неверная скидка.' }, { status: 400 })
      await setPromo({ code, type, value, max })
      await addLog('promo', `Промокод ${code} создан: −${value}${type === 'percent' ? '%' : ' ₽'}`)
      return NextResponse.json({ ok: true })
    }
    const p = await getPromo(code)
    if (!p) return NextResponse.json({ error: 'Промокод не найден.' }, { status: 404 })
    if (b.a === 'promo_toggle') {
      await setPromo({ code, type: p.type, value: p.value, max: p.max, off: !p.off })
      await addLog('promo', `Промокод ${code} ${p.off ? 'включён' : 'выключен'}`)
      return NextResponse.json({ ok: true })
    }
    if (b.a === 'promo_del') {
      await delPromo(code)
      await addLog('promo', `Промокод ${code} удалён`)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Неизвестное действие.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: `Ошибка базы: ${(e as Error).message}` }, { status: 500 })
  }
}
