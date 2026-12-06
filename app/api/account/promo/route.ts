import { NextResponse } from 'next/server'
import { checkPromoFor, dbOn, setAcctPromo } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Активировать промокод в аккаунте (или снять). Он подставится в конструкторе сам.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  if (!dbOn()) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 503 })
  let b: { code?: string; remove?: boolean } = {}
  try {
    b = await req.json()
  } catch {
    /* пусто */
  }
  try {
    if (b.remove) {
      await setAcctPromo(u.id, null)
      return NextResponse.json({ ok: true })
    }
    const r = await checkPromoFor(String(b.code || ''), 1000, u.id)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
    await setAcctPromo(u.id, r.code)
    return NextResponse.json({ ok: true, code: r.code, label: r.label })
  } catch {
    return NextResponse.json({ ok: false, error: 'error' }, { status: 500 })
  }
}
