import { dbOn, getModChunk, getModFile } from '@/lib/server/db'

// Отдача загруженного файла мода (потоком, кусок за куском)
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!dbOn() || !/^[a-f0-9]{10,20}$/.test(id)) return new Response(null, { status: 404 })
  const f = await getModFile(id).catch(() => null)
  if (!f) return new Response(null, { status: 404 })
  let i = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (i >= f.chunks) return ctrl.close()
      const c = await getModChunk(id, i++)
      if (!c) return ctrl.error(new Error('chunk'))
      ctrl.enqueue(new Uint8Array(c))
    },
  })
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_')
  return new Response(stream, {
    headers: {
      'Content-Type': f.mime || 'application/octet-stream',
      'Content-Length': String(f.size),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
