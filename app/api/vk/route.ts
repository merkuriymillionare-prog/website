import { after } from 'next/server'
import { once } from '@/lib/server/db'
import { handleVkMessage } from '@/lib/server/vkbot'

// Callback API сообщества VK. В настройках сообщества: Работа с API → Callback API → адрес https://САЙТ/api/vk,
// событие «Входящее сообщение», секретный ключ = VK_SECRET. Строку подтверждения положи в VK_CONFIRM.
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const ok = () => new Response('ok', { headers: { 'Content-Type': 'text/plain' } })

export async function POST(req: Request) {
  const b = await req.json().catch(() => null)
  if (!b || typeof b !== 'object') return ok()
  if (b.type === 'confirmation') {
    if (process.env.VK_GROUP_ID && String(b.group_id) !== String(process.env.VK_GROUP_ID)) return new Response('bad group', { status: 403 })
    return new Response(process.env.VK_CONFIRM || '', { headers: { 'Content-Type': 'text/plain' } })
  }
  if (process.env.VK_SECRET && b.secret !== process.env.VK_SECRET) return new Response('forbidden', { status: 403 })
  if (b.type === 'message_new') {
    const msg = b.object?.message
    if (!msg) return ok()
    // VK может присылать событие повторно, если ответили не сразу
    const key = `vkmsg:${msg.peer_id}:${msg.conversation_message_id || msg.id}`
    after(async () => {
      try {
        if (await once(key, 3600)) await handleVkMessage(msg)
      } catch {
        /* не роняем обработчик */
      }
    })
  }
  return ok()
}
