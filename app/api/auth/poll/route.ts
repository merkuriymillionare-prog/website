import { NextResponse } from 'next/server'
import { dbOn } from '@/lib/server/db'
import { dropChallenge, getChallenge, pendingExists } from '@/lib/server/pass'
import { finishLogin } from '@/lib/server/login'

// Сайт опрашивает: нажали ли «Это я» (вход) или Start (регистрация) в Telegram. Идентификатор знает только этот браузер.
export const dynamic = 'force-dynamic'
const H = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  if (!dbOn()) return NextResponse.json({ status: 'gone' }, { headers: H })
  const id = new URL(req.url).searchParams.get('id') || ''
  const c = await getChallenge(id)
  if (!c) return NextResponse.json({ status: (await pendingExists(id)) ? 'wait' : 'gone' }, { headers: H })
  if (c.status === 'wait') return NextResponse.json({ status: 'wait' }, { headers: H })
  await dropChallenge(id) // одноразово
  if (c.status === 'no') return NextResponse.json({ status: 'denied', why: c.why || '' }, { headers: H })
  const res = NextResponse.json({ status: 'ok' }, { headers: H })
  res.headers.append('Set-Cookie', await finishLogin(req, { id: c.uid, name: c.name, username: c.username, photo: c.photo }, 'Пароль'))
  return res
}
