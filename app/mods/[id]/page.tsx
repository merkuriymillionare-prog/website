import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { dbOn, getMod, listMods } from '@/lib/server/db'
import { catTitle } from '@/lib/mods'
import View from './view'

// Отдельная страница мода: можно делиться ссылкой, у неё свой заголовок и картинка для превью
export const dynamic = 'force-dynamic'

async function load(id: string) {
  if (!dbOn() || !/^[a-z0-9]{4,20}$/.test(id)) return null
  const m = await getMod(id).catch(() => null)
  if (!m || !m.shown) return null
  const stat = (await listMods().catch(() => [])).find((x) => x.id === id)
  return { m, downloads: stat?.downloads ?? 0, views: stat?.views ?? 0 }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const r = await load(id)
  if (!r) return { title: 'Мод не найден' }
  const site = (process.env.SITE_URL || 'https://www.nelacostework.me').replace(/\/$/, '')
  const desc = (r.m.desc || `${catTitle(r.m.cat)} для CRMP от ${r.m.author}`).slice(0, 180)
  const img = r.m.images[0] ? `${site}${r.m.images[0]}` : undefined
  return {
    title: `${r.m.title} | NELACOSTE WORK`,
    description: desc,
    openGraph: { title: r.m.title, description: desc, url: `${site}/mods/${id}`, images: img ? [img] : undefined, type: 'article' },
    twitter: { card: img ? 'summary_large_image' : 'summary', title: r.m.title, description: desc, images: img ? [img] : undefined },
  }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const r = await load(id)
  if (!r) notFound()
  const { m } = r
  return (
    <View
      mod={{ id: m.id, title: m.title, cat: m.cat, author: m.author, desc: m.desc, images: m.images, downloads: r.downloads, views: r.views, createdAt: m.createdAt, hasLink: !!m.link }}
    />
  )
}
