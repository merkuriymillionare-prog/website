import { readSession } from '@/lib/server/session'
import { tgApi, tgJson } from '@/lib/server/telegram'

// Аватарка вошедшего пользователя из его профиля Telegram (токен бота наружу не попадает).
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const u = await readSession(req)
  if (!u || !process.env.TG_BOT_TOKEN) return new Response(null, { status: 404 })
  try {
    const ph = await tgJson('getUserProfilePhotos', { user_id: Number(u.id), limit: 1 })
    const sizes = ph?.photos?.[0]
    if (!sizes?.length) return new Response(null, { status: 404 })
    const pick = sizes.find((s: { width: number }) => s.width >= 160) || sizes[sizes.length - 1]
    const f = await tgJson('getFile', { file_id: pick.file_id })
    if (!f?.file_path) return new Response(null, { status: 404 })
    const base = tgApi('x').replace(/\/bot[^/]*\/x$/, '')
    const img = await fetch(`${base}/file/bot${process.env.TG_BOT_TOKEN}/${f.file_path}`)
    if (!img.ok) return new Response(null, { status: 404 })
    return new Response(await img.arrayBuffer(), {
      headers: { 'Content-Type': img.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' },
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}
