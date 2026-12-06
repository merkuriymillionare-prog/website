import { NextResponse } from 'next/server'
import { dbOn } from '@/lib/server/db'
import { endAllSessions, endSession, listSessions, readSession } from '@/lib/server/session'
import { sameOrigin } from '@/lib/server/auth'

// Устройства, на которых открыт аккаунт: список, завершить одно, выйти везде
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ error: 'auth' }, { status: 401, headers: H })
  return NextResponse.json({ sessions: await listSessions(u.id, u.sid) }, { headers: H })
}

export async function POST(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ error: 'auth' }, { status: 401, headers: H })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403, headers: H })
  const b = await req.json().catch(() => ({}))
  if (b.all) {
    const n = await endAllSessions(u.id, u.sid) // остальные отключаются, текущее остаётся
    return NextResponse.json({ ok: true, ended: n }, { headers: H })
  }
  const ok = await endSession(u.id, String(b.id || ''))
  return NextResponse.json({ ok }, { headers: H })
}
