import { dbOn, getPostImage } from '@/lib/server/db'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !/^[a-f0-9]{10,20}$/.test(id)) return new Response(null, { status: 404 })
  const img = await getPostImage(id).catch(() => null)
  if (!img) return new Response(null, { status: 404 })
  return new Response(new Uint8Array(img.data), {
    headers: { 'Content-Type': img.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  })
}
