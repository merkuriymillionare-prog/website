import { randomBytes, timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { MOD_FILE_MAX, addLog, cmd, dbOn, delMod, delModFile, getMod, putModChunk, saveMod, saveModFile, savePostImage, type Mod } from '@/lib/server/db'
import { MOD_CATS } from '@/lib/mods'
import { detectImage } from '@/lib/server/validate'

// Массовый импорт модов с компьютера (скрипт tools/import_mods.py).
// Доступ по ключу MODS_IMPORT_KEY (Vercel → Environment Variables, минимум 16 символов) в заголовке Authorization: Bearer …
// Повторный запуск безопасен: мод с тем же key обновляется, а не дублируется.
export const dynamic = 'force-dynamic'
const CHUNK = 512 * 1024

function authed(req: NextRequest) {
  const secret = process.env.MODS_IMPORT_KEY || ''
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  return secret.length >= 16 && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret))
}
const str = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)

export async function POST(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  if (!dbOn()) return NextResponse.json({ error: 'База не подключена.' }, { status: 503 })
  const op = req.headers.get('x-op') || ''

  if (op === 'image') {
    const buf = Buffer.from(await req.arrayBuffer())
    if (!buf.length || buf.length > 700 * 1024) return NextResponse.json({ error: 'Картинка пустая или больше 700 КБ.' }, { status: 413 })
    const type = detectImage(buf)
    if (!type) return NextResponse.json({ error: 'Нужна картинка WebP, PNG или JPG.' }, { status: 415 })
    const id = randomBytes(6).toString('hex')
    await savePostImage(id, buf.toString('base64'), type.mime)
    return NextResponse.json({ ok: true, path: `/api/post-img/${id}` })
  }

  if (op === 'chunk') {
    const h = req.headers
    const q = new URL(req.url).searchParams
    const g = (k: string) => q.get(k) ?? h.get('x-' + k)
    const idx = Number(g('idx'))
    const total = Number(g('total'))
    const size = Number(g('size'))
    let id = (g('id') || '').toLowerCase()
    const name = decodeURIComponent(g('name') || 'mod.zip').replace(/[^\w.\- ()]/g, '_').slice(0, 80) || 'mod.zip'
    if (!Number.isInteger(idx) || !Number.isInteger(total) || idx < 0 || total < 1 || idx >= total) return NextResponse.json({ error: 'Неверные параметры.' }, { status: 400 })
    if (!(size > 0) || size > MOD_FILE_MAX) return NextResponse.json({ error: 'Файл больше 25 МБ.' }, { status: 413 })
    if (idx === 0) id = randomBytes(7).toString('hex')
    else if (!/^[a-f0-9]{14}$/.test(id)) return NextResponse.json({ error: 'Неверный идентификатор.' }, { status: 400 })
    const buf = Buffer.from(await req.arrayBuffer())
    if (!buf.length || buf.length > CHUNK + 1024) return NextResponse.json({ error: 'Неверный размер куска.' }, { status: 400 })
    await putModChunk(id, idx, buf.toString('base64'))
    if (idx === total - 1) await saveModFile({ id, name, size, chunks: total, mime: 'application/octet-stream' })
    return NextResponse.json({ ok: true, id, done: idx === total - 1, path: idx === total - 1 ? `/api/mods/file/${id}` : undefined })
  }

  if (op === 'mod') {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const key = str(b.key, 60)
    const title = str(b.title, 90)
    const cat = str(b.cat, 12)
    const link = str(b.link, 500)
    if (!/^[\w.-]{1,60}$/.test(key) || !title) return NextResponse.json({ error: 'Нужны key и title.' }, { status: 400 })
    if (!MOD_CATS.some((c) => c.id === cat)) return NextResponse.json({ error: `Неизвестная категория «${cat}».` }, { status: 400 })
    if (link && !/^https?:\/\/\S+$/i.test(link) && !/^\/api\/mods\/file\/[a-f0-9]{10,20}$/.test(link)) return NextResponse.json({ error: 'Плохая ссылка.' }, { status: 400 })
    const images = (Array.isArray(b.images) ? b.images : []).map(String).filter((x) => /^\/api\/post-img\/[a-f0-9]{10,20}$/.test(x)).slice(0, 6)
    const oldId = (await cmd(['GET', `modimp:${key}`])) as string | null
    const old: Mod | null = oldId ? await getMod(oldId) : null
    const now = Date.now()
    const m: Mod = {
      id: old?.id ?? now.toString(36) + Math.floor(Math.random() * 36 * 36).toString(36),
      title, cat, link,
      author: str(b.author, 40) || 'NELACOSTE',
      desc: str(b.desc, 3000),
      images,
      shown: b.shown !== false,
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      baseDownloads: old?.baseDownloads,
    }
    await saveMod(m)
    await cmd(['SET', `modimp:${key}`, m.id])
    // при повторном импорте старые картинка и файл больше не нужны, чтобы не копились в базе
    if (old) {
      for (const im of old.images) {
        const k = im.match(/^\/api\/post-img\/([a-f0-9]{10,20})$/)
        if (k && !images.includes(im)) await cmd(['DEL', `postimg:${k[1]}`])
      }
      const f = old.link.match(/^\/api\/mods\/file\/([a-f0-9]{10,20})$/)
      if (f && old.link !== link) await delModFile(f[1]).catch(() => {})
    }
    return NextResponse.json({ ok: true, id: m.id, updated: !!old })
  }

  if (op === 'remove') {
    // удалить ранее импортированные моды (освободить место в базе)
    const b = await req.json().catch(() => ({}))
    const keys: string[] = (Array.isArray(b.keys) ? b.keys : []).map(String).filter((k: string) => /^[\w.-]{1,60}$/.test(k)).slice(0, 400)
    let n = 0
    for (const k of keys) {
      const id = (await cmd(['GET', `modimp:${k}`])) as string | null
      if (!id) continue
      await delMod(id)
      await cmd(['DEL', `modimp:${k}`])
      n++
    }
    await addLog('admin', `Импорт модов: удалено ${n} шт.`)
    return NextResponse.json({ ok: true, removed: n })
  }

  if (op === 'done') {
    await addLog('admin', `Импорт модов с компьютера: ${str(req.headers.get('x-count'), 6)} шт.`)
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'unknown op' }, { status: 400 })
}
