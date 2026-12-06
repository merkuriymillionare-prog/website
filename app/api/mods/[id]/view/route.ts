import { NextResponse } from 'next/server'
import { bumpMod, dbOn, once } from '@/lib/server/db'

// Просмотр карточки мода (один раз в сутки с адреса)
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !/^[a-z0-9]{4,20}$/.test(id)) return NextResponse.json({ ok: false }, { status: 404 })
  const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
  if (await once(`modv:${id}:${ip}`, 86400).catch(() => false)) await bumpMod(id, 'v').catch(() => {})
  return NextResponse.json({ ok: true })
}
