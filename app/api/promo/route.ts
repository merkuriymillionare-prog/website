import { NextResponse } from 'next/server'
import { checkPromoFor, dbOn, hit } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Проверка промокода из конструктора: GET /api/promo?code=ABC&total=500
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const u = new URL(req.url)
  const total = Math.max(0, Math.min(100000, Math.round(Number(u.searchParams.get('total')) || 0)))
  if (!dbOn()) return NextResponse.json({ ok: false, error: 'no_db' })
  try {
    // защита от подбора кодов: не больше 30 проверок за 10 минут с одного адреса
    const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
    if ((await hit(`promochk:${ip}`, 600)) > 30) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    return NextResponse.json(await checkPromoFor(u.searchParams.get('code') || '', total, (await readSession(req))?.id))
  } catch {
    return NextResponse.json({ ok: false, error: 'error' })
  }
}
