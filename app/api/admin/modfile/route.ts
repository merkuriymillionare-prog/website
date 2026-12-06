import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { MOD_FILE_MAX, dbOn, putModChunk, saveModFile } from '@/lib/server/db'
import { guard } from '@/lib/server/guard'

// Загрузка файла мода кусками по 512 КБ (админка режет файл сама). Хранится в базе, лимит 25 МБ.
export const dynamic = 'force-dynamic'
const CHUNK = 512 * 1024

export async function POST(req: NextRequest) {
  const denied = guard(req, true)
  if (denied) return denied
  if (!dbOn()) return NextResponse.json({ error: 'База не подключена.' }, { status: 503 })
  const h = req.headers
  const idx = Number(h.get('x-idx'))
  const total = Number(h.get('x-total'))
  const size = Number(h.get('x-size'))
  let id = (h.get('x-id') || '').toLowerCase()
  const name = decodeURIComponent(h.get('x-name') || 'mod.zip').replace(/[^\w.\- ()а-яА-ЯёЁ]/g, '_').slice(0, 80) || 'mod.zip'
  if (!Number.isInteger(idx) || !Number.isInteger(total) || idx < 0 || total < 1 || idx >= total || total > Math.ceil(MOD_FILE_MAX / CHUNK) + 1) return NextResponse.json({ error: 'Неверные параметры.' }, { status: 400 })
  if (!(size > 0) || size > MOD_FILE_MAX) return NextResponse.json({ error: 'Файл больше 25 МБ. Загрузи его на диск и вставь ссылку.' }, { status: 413 })
  if (idx === 0) id = randomBytes(7).toString('hex')
  else if (!/^[a-f0-9]{14}$/.test(id)) return NextResponse.json({ error: 'Неверный идентификатор загрузки.' }, { status: 400 })
  const buf = Buffer.from(await req.arrayBuffer())
  if (buf.length === 0 || buf.length > CHUNK + 1024) return NextResponse.json({ error: 'Неверный размер куска.' }, { status: 400 })
  try {
    await putModChunk(id, idx, buf.toString('base64'))
    if (idx === total - 1) await saveModFile({ id, name, size, chunks: total, mime: 'application/octet-stream' })
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить файл в базу.' }, { status: 502 })
  }
  return NextResponse.json({ ok: true, id, done: idx === total - 1, path: idx === total - 1 ? `/api/mods/file/${id}` : undefined })
}
