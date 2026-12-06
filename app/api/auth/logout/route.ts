import { NextResponse } from 'next/server'
import { cmd } from '@/lib/server/db'
import { cookieHeader, readSession } from '@/lib/server/session'

export const dynamic = 'force-dynamic'

// Выход: сессия удаляется и на сервере, поэтому украденная cookie после выхода уже не работает
export async function POST(req: Request) {
  const s = await readSession(req)
  if (s) {
    await cmd(['DEL', `sess:${s.sid}`]).catch(() => {})
    await cmd(['ZREM', `usess:${s.id}`, s.sid]).catch(() => {})
  }
  const res = NextResponse.json({ ok: true })
  res.headers.append('Set-Cookie', cookieHeader('', true))
  return res
}
