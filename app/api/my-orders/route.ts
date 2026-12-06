import { NextResponse } from 'next/server'
import { dbOn, listUserOrders } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Заявки вошедшего пользователя (только его собственные)
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  if (!dbOn()) return NextResponse.json({ ok: true, orders: [] })
  try {
    const orders = (await listUserOrders(u.id)).map((o) => ({ id: o.id, status: o.status, final: o.final, createdAt: o.createdAt, text: o.text.split('\n').slice(0, 1).join('') }))
    return NextResponse.json({ ok: true, orders }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ ok: true, orders: [] })
  }
}
