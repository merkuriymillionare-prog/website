import { NextResponse } from 'next/server'
import { dbOn, listPosts, postStats } from '@/lib/server/db'
import { visitor } from '@/lib/server/visitor'

export const dynamic = 'force-dynamic'

// Публичная лента постов: текст, картинка, лайки, просмотры. Писать может только владелец (через админку).
export async function GET(req: Request) {
  if (!dbOn()) return NextResponse.json({ posts: [] })
  const v = await visitor(req)
  try {
    const posts = await listPosts(60)
    const out = await Promise.all(posts.map(async (p) => ({ ...p, ...(await postStats(p.id, v.who)) })))
    const res = NextResponse.json({ posts: out })
    if (v.setCookie) res.headers.append('Set-Cookie', v.setCookie)
    return res
  } catch {
    return NextResponse.json({ posts: [] })
  }
}
