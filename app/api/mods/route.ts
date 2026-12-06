import { NextResponse } from 'next/server'
import { dbOn, listMods } from '@/lib/server/db'
import type { PublicMod } from '@/lib/mods'

// Публичный каталог модов (только показанные). Ссылка на скачивание наружу не отдаётся: счётчик идёт через /api/mods/ID/dl.
export const dynamic = 'force-dynamic'

export async function GET() {
  if (!dbOn()) return NextResponse.json([])
  try {
    const list: PublicMod[] = (await listMods())
      .filter((m) => m.shown)
      .map((m) => ({ id: m.id, title: m.title, cat: m.cat, author: m.author, desc: m.desc, images: m.images, downloads: m.downloads, views: m.views, createdAt: m.createdAt, hasLink: !!m.link }))
    return NextResponse.json(list, { headers: { 'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=60' } })
  } catch {
    return NextResponse.json([])
  }
}
