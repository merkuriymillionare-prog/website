import { NextResponse } from 'next/server'
import { dbOn, listOrders, patchOrder } from '@/lib/server/db'
import { STATUS, tgCall } from '@/lib/server/telegram'

// Ежедневное напоминание о зависших заявках (запускается по расписанию из vercel.json).
// Нужна переменная CRON_SECRET: Vercel сам присылает её в заголовке Authorization.
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, error: 'no_secret' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 })
  if (!dbOn() || !process.env.TG_BOT_TOKEN || !process.env.TG_CHAT_ID) return NextResponse.json({ ok: false, error: 'not_configured' })

  const DAY = 24 * 60 * 60 * 1000
  const now = Date.now()
  const stale = (await listOrders(200)).filter(
    (o) => ['n', 'w', 'p'].includes(o.status) && now - o.updatedAt > DAY && now - (o.lastRemind || 0) > DAY
  )
  if (!stale.length) return NextResponse.json({ ok: true, count: 0 })

  const lines = stale.slice(0, 25).map((o) => {
    const days = Math.floor((now - o.updatedAt) / DAY)
    return `${STATUS[o.status]} №${o.id} · ${o.contact} · ${o.final} ₽ · без движения ${days} дн.`
  })
  await tgCall('sendMessage', {
    chat_id: process.env.TG_CHAT_ID,
    text: `⏰ Напоминание: заявки без движения больше суток (${stale.length})\n\n${lines.join('\n')}\n\nОткрыть: /orders`,
  })
  for (const o of stale) await patchOrder(o.id, { lastRemind: now, updatedAt: o.updatedAt }).catch(() => null)
  return NextResponse.json({ ok: true, count: stale.length })
}
