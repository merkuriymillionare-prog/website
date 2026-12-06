import { NextResponse } from 'next/server'
import { dbOn, getPost, hit, postStats, togglePostLike } from '@/lib/server/db'
import { visitor } from '@/lib/server/visitor'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !/^[a-z0-9]{4,16}$/.test(id)) return NextResponse.json({ ok: false }, { status: 400 })
  const v = await visitor(req)
  try {
    if ((await hit(`like:${v.who}`, 600)) > 60) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
    if (!(await getPost(id))) return NextResponse.json({ ok: false }, { status: 404 })
    await togglePostLike(id, v.who)
    const res = NextResponse.json({ ok: true, ...(await postStats(id, v.who)) })
    if (v.setCookie) res.headers.append('Set-Cookie', v.setCookie)
    return res
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
