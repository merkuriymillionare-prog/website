import { getReview } from '@/lib/server/db'
import { tgApi, tgJson } from '@/lib/server/telegram'

// Аватарка автора отзыва: берём фото профиля из Telegram и отдаём как картинку (токен бота наружу не попадает).
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[A-Za-z0-9]{4,12}$/.test(id) || !process.env.TG_BOT_TOKEN) return new Response(null, { status: 404 })
  try {
    const r = await getReview(id)
    if (!r?.avatar || !r.shown) return new Response(null, { status: 404 })
    if (/^https:\/\/[\w.-]+\.(userapi\.com|vk\.com|vk-cdn\.net|vkuserphoto\.ru)\//.test(r.avatar)) return Response.redirect(r.avatar, 302) // аватарка из VK
    const f = await tgJson('getFile', { file_id: r.avatar })
    if (!f?.file_path) return new Response(null, { status: 404 })
    const base = tgApi('x').replace(/\/bot[^/]*\/x$/, '')
    const img = await fetch(`${base}/file/bot${process.env.TG_BOT_TOKEN}/${f.file_path}`)
    if (!img.ok) return new Response(null, { status: 404 })
    return new Response(await img.arrayBuffer(), {
      headers: { 'Content-Type': img.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'public, max-age=86400, s-maxage=86400' },
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}
