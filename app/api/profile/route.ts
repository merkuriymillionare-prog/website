import { NextResponse } from 'next/server'
import { dbOn, getProfile, setProfile, setUserAvatar, type Profile } from '@/lib/server/db'
import { readSession } from '@/lib/server/session'

// Настройки личного кабинета: ник, о себе, контакт, цвет, аватарка
export const dynamic = 'force-dynamic'

const clean = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n)

export async function POST(req: Request) {
  const u = await readSession(req)
  if (!u) return NextResponse.json({ ok: false, error: 'auth' }, { status: 401 })
  if (!dbOn()) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 503 })
  const b = await req.json().catch(() => ({}))
  const p: Profile = await getProfile(u.id)
  if ('nick' in b) p.nick = clean(b.nick, 32) || undefined
  if ('bio' in b) p.bio = clean(b.bio, 160) || undefined
  if ('contact' in b) p.contact = clean(b.contact, 80) || undefined
  if ('accent' in b) p.accent = /^#[0-9a-fA-F]{6}$/.test(String(b.accent)) ? String(b.accent).toLowerCase() : undefined
  if ('avatar' in b) {
    if (b.avatar === null) {
      await setUserAvatar(u.id, null)
      p.ava = undefined
    } else {
      const d = String(b.avatar)
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d) || d.length > 150_000) return NextResponse.json({ ok: false, error: 'bad_image' }, { status: 400 })
      await setUserAvatar(u.id, d)
      p.ava = Date.now()
    }
  }
  await setProfile(u.id, p)
  return NextResponse.json({ ok: true, profile: p })
}
