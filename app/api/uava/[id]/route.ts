import { getUserAvatar } from '@/lib/server/db'

// Своя аватарка клиента, загруженная в личном кабинете
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^(vk)?\d{3,20}$/.test(id)) return new Response(null, { status: 404 })
  try {
    const d = await getUserAvatar(id)
    const m = d && d.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/)
    if (!m) return new Response(null, { status: 404 })
    return new Response(Buffer.from(m[2], 'base64'), { headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' } })
  } catch {
    return new Response(null, { status: 404 })
  }
}
