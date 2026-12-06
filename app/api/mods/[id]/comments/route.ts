import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { addLog, addModComment, banKeyId, dbOn, delModComment, getMod, getModComment, getProfile, hit, isBanned, listModComments } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Комментарии к моду: читать может любой, писать и удалять свои только вошедшие на сайте
export const dynamic = 'force-dynamic'
const ok = (id: string) => /^[a-z0-9]{4,20}$/.test(id)

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !ok(id)) return NextResponse.json({ comments: [] })
  const me = await readSession(req)
  const list = (await listModComments(id, 100).catch(() => [])).map((c) => ({ id: c.id, name: c.name, photo: c.photo, text: c.text, createdAt: c.createdAt, mine: !!me && me.id === c.uid }))
  return NextResponse.json({ comments: list }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  if (!dbOn() || !ok(id)) return NextResponse.json({ ok: false }, { status: 404 })
  if (await isBanned([banKeyId(u.id)]).catch(() => false)) return NextResponse.json({ ok: false, error: 'banned' }, { status: 403 })
  if ((await hit(`mcm:${u.id}`, 60)) > 3) return NextResponse.json({ ok: false, error: 'too_many' }, { status: 429 })
  const m = await getMod(id).catch(() => null)
  if (!m || !m.shown) return NextResponse.json({ ok: false }, { status: 404 })
  const b = await req.json().catch(() => ({}))
  const text = String(b.text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 500)
  if (text.length < 2) return NextResponse.json({ ok: false, error: 'short' }, { status: 400 })
  const prof = await getProfile(u.id).catch(() => ({}) as { nick?: string; ava?: number })
  const photo = prof.ava ? `/api/uava/${u.id}?v=${prof.ava}` : u.photo
  const c = { id: randomBytes(6).toString('hex'), modId: id, uid: u.id, name: (prof.nick || u.name || 'Клиент').slice(0, 40), photo, text, createdAt: Date.now() }
  await addModComment(c)
  await addLog('admin', `Комментарий к моду «${m.title}» от ${c.name}: ${text.slice(0, 60)}`)
  return NextResponse.json({ ok: true, comment: { id: c.id, name: c.name, photo: c.photo, text: c.text, createdAt: c.createdAt, mine: true } })
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  const cid = new URL(req.url).searchParams.get('cid') || ''
  const c = /^[a-f0-9]{12}$/.test(cid) ? await getModComment(cid).catch(() => null) : null
  if (!c || c.modId !== id || c.uid !== u.id) return NextResponse.json({ ok: false }, { status: 404 })
  await delModComment(cid)
  return NextResponse.json({ ok: true })
}
