import { NextResponse } from 'next/server'
import { addLog, cmd, dbOn } from '@/lib/server/db'
import { delCred } from '@/lib/server/pass'
import { cookieHeader, endAllSessions, readSession } from '@/lib/server/session'
import { sameOrigin } from '@/lib/server/auth'

// Удаление своих данных: профиль, аватар, избранное, сессии, запись о клиенте. Заявки остаются у мастера (это его рабочий учёт).
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ error: 'auth' }, { status: 401 })
  if (!sameOrigin(req.headers.get('origin'), req.headers.get('host'))) return NextResponse.json({ error: 'origin' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  if (b.confirm !== 'УДАЛИТЬ') return NextResponse.json({ error: 'confirm' }, { status: 400 })
  const favs: string[] = (await cmd(['SMEMBERS', `fav:${u.id}`])) || []
  for (const m of favs) await cmd(['SREM', `favm:${m}`, u.id])
  await endAllSessions(u.id)
  await delCred(u.id)
  for (const k of [`fav:${u.id}`, `prof:${u.id}`, `uava:${u.id}`, `user:${u.id}`, `usess:${u.id}`]) await cmd(['DEL', k])
  await cmd(['ZREM', 'users', u.id])
  await addLog('login', `Клиент удалил свой аккаунт (id ${u.id})`)
  const res = NextResponse.json({ ok: true })
  res.headers.append('Set-Cookie', cookieHeader('', true))
  return res
}
