import { bumpMod, dbOn, getMod, once } from '@/lib/server/db'

// Скачивание мода: считаем (не чаще раза в сутки с одного адреса) и перенаправляем на ссылку, которую задал владелец.
export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !/^[a-z0-9]{4,20}$/.test(id)) return new Response(null, { status: 404 })
  const m = await getMod(id).catch(() => null)
  const local = /^\/api\/mods\/file\/[a-f0-9]{10,20}$/.test(m?.link || '')
  if (!m || !m.shown || !(local || /^https?:\/\//i.test(m.link))) return new Response(null, { status: 404 })
  const ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()
  if (await once(`moddl:${id}:${ip}`, 86400).catch(() => false)) await bumpMod(id, 'd').catch(() => {})
  return new Response(null, { status: 302, headers: { Location: local ? new URL(m.link, req.url).toString() : m.link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
