import { randomBytes } from 'node:crypto'
import { readSession } from './session'

// Кто смотрит/лайкает: вошедший аккаунт или анонимный посетитель (cookie nw_vid на год).
export async function visitor(req: Request): Promise<{ who: string; setCookie?: string }> {
  const me = await readSession(req)
  if (me) return { who: `t${me.id}` }
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)nw_vid=([a-f0-9]{16,32})/)
  if (m) return { who: `v${m[1]}` }
  const id = randomBytes(12).toString('hex')
  return {
    who: `v${id}`,
    setCookie: `nw_vid=${id}; Path=/; HttpOnly; SameSite=Lax; ${process.env.NODE_ENV === 'production' ? 'Secure; ' : ''}Max-Age=31536000`,
  }
}
