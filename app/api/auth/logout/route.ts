import { NextResponse } from 'next/server'
import { cookieHeader } from '@/lib/server/session'

export const dynamic = 'force-dynamic'

export async function POST() {
  const res = NextResponse.json({ ok: true })
  res.headers.append('Set-Cookie', cookieHeader('', true))
  return res
}
