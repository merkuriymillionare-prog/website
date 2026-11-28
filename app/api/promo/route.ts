import { NextResponse } from 'next/server'
import { checkPromo, dbOn } from '@/lib/server/db'

// Проверка промокода из конструктора: GET /api/promo?code=ABC&total=500
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const u = new URL(req.url)
  const total = Math.max(0, Math.min(100000, Math.round(Number(u.searchParams.get('total')) || 0)))
  if (!dbOn()) return NextResponse.json({ ok: false, error: 'no_db' })
  try {
    return NextResponse.json(await checkPromo(u.searchParams.get('code') || '', total))
  } catch {
    return NextResponse.json({ ok: false, error: 'error' })
  }
}
