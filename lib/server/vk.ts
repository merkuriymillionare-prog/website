// VK: бот сообщества (Callback API).
// Переменные: VK_TOKEN (ключ доступа сообщества), VK_GROUP_ID, VK_CONFIRM (строка подтверждения), VK_SECRET (секретный ключ).

export const isVk = (chat: string) => /^vk\d+$/.test(chat)
export const vkOn = () => !!process.env.VK_TOKEN
const API = (process.env.VK_API_BASE || 'https://api.vk.com/method').replace(/\/$/, '') + '/'
const V = '5.199'

export async function vkApi(method: string, params: Record<string, string | number>): Promise<any> {
  const token = process.env.VK_TOKEN
  if (!token) return null
  try {
    const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), access_token: token, v: V })
    const r = await fetch(API + method, { method: 'POST', body, cache: 'no-store' })
    const j = await r.json()
    return j?.response ?? null
  } catch {
    return null
  }
}

/** Сообщение пользователю от имени сообщества. Человек должен сам разрешить сообщения или написать первым. */
export async function vkSend(chat: string, text: string, keyboard?: unknown): Promise<boolean> {
  const id = chat.replace(/^vk/, '')
  if (!/^\d+$/.test(id) || !text.trim()) return false
  const r = await vkApi('messages.send', {
    user_id: id,
    random_id: Math.floor(Math.random() * 2_000_000_000),
    message: text.slice(0, 4000),
    ...(keyboard ? { keyboard: JSON.stringify(keyboard) } : {}),
  })
  return r != null
}

export async function vkUser(id: string): Promise<{ name: string; photo?: string }> {
  const r = await vkApi('users.get', { user_ids: id, fields: 'photo_200' })
  const u = Array.isArray(r) ? r[0] : null
  return { name: u ? [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 60) : 'Клиент VK', photo: u?.photo_200 || undefined }
}
