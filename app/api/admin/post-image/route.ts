import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { dbOn, savePostImage } from '@/lib/server/db'
import { guard } from '@/lib/server/guard'
import { detectImage } from '@/lib/server/validate'

export const dynamic = 'force-dynamic'

// Картинка к посту: хранится в базе (без GitHub). Админка заранее сжимает её в WebP.
export async function POST(req: NextRequest) {
  const denied = guard(req, true)
  if (denied) return denied
  if (!dbOn()) return NextResponse.json({ error: 'База не подключена.' }, { status: 503 })
  const buf = Buffer.from(await req.arrayBuffer())
  if (buf.length === 0) return NextResponse.json({ error: 'Пустой файл.' }, { status: 400 })
  if (buf.length > 700 * 1024) return NextResponse.json({ error: 'Картинка слишком тяжёлая (после сжатия больше 700 КБ).' }, { status: 413 })
  const type = detectImage(buf)
  if (!type) return NextResponse.json({ error: 'Нужна картинка WebP, PNG или JPG.' }, { status: 415 })
  const id = randomBytes(6).toString('hex')
  try {
    await savePostImage(id, buf.toString('base64'), type.mime)
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить картинку в базу.' }, { status: 502 })
  }
  return NextResponse.json({ ok: true, path: `/api/post-img/${id}` })
}
