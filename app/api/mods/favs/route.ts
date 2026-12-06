import { NextResponse } from 'next/server'
import { dbOn, favList } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Избранные моды вошедшего пользователя
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const u = await readSession(req)
  if (!u || !dbOn()) return NextResponse.json({ ids: [], auth: !!u })
  return NextResponse.json({ ids: await favList(u.id).catch(() => []), auth: true }, { headers: { 'Cache-Control': 'no-store' } })
}
