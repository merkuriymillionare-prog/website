import { NextResponse } from 'next/server'
import { checkPromo, dbOn, getAcctPromo, getProfile, type Profile } from '@/lib/server/db'
import { readSession, type SessionUser } from '@/lib/server/session'

// Кто сейчас вошёл на сайт, его активный промокод и username бота
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  let user = (await readSession(req)) as (SessionUser & { tgName?: string; sid?: string }) | null
  if (user) delete user.sid
  let profile: Profile = {}
  let promo: { code: string; label: string } | null = null
  if (user && dbOn()) {
    try {
      profile = await getProfile(user.id)
      user = { ...user, tgName: user.name, name: profile.nick || user.name, photo: profile.ava ? `/api/uava/${user.id}?v=${profile.ava}` : user.photo }
      const code = await getAcctPromo(user.id)
      if (code) {
        const r = await checkPromo(code, 1000)
        if (r.ok) promo = { code: r.code, label: r.label }
      }
    } catch {
      /* без промокода */
    }
  }
  return NextResponse.json({ user, profile, promo, bot: process.env.TG_BOT_USERNAME || '', vkGroup: process.env.VK_GROUP_ID || '' }, { headers: { 'Cache-Control': 'no-store' } })
}
