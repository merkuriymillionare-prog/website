import { NextResponse } from 'next/server'
import { dbOn, favToggle, getMod, hit } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// В избранное / из избранного (только для вошедших)
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  if (!dbOn() || !/^[a-z0-9]{4,20}$/.test(id)) return NextResponse.json({ ok: false }, { status: 404 })
  if ((await hit(`favrl:${u.id}`, 60)) > 40) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
  const m = await getMod(id).catch(() => null)
  if (!m || !m.shown) return NextResponse.json({ ok: false }, { status: 404 })
  return NextResponse.json({ ok: true, fav: await favToggle(u.id, id) })
}
