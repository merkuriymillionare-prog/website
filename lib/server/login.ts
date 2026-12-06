import { recordLogin } from '@/lib/server/db'
import { tgCall } from '@/lib/server/telegram'
import { createSession, cookieHeader, type SessionUser } from '@/lib/server/session'
import { isVk, vkSend } from '@/lib/server/vk'

/** Завершает вход: создаёт серверную сессию, пишет в журнал и предупреждает владельца о новом устройстве.
 *  Возвращает заголовок Set-Cookie. */
export async function finishLogin(req: Request, u: SessionUser, how: 'код' | 'кнопка' | 'VK' | 'VK-бот' | 'Telegram' | 'Пароль'): Promise<string> {
  const s = await createSession(req, u, how)
  await recordLogin(u, how)
  if (s.newDevice) {
    const text = `🔐 Вход в аккаунт на сайте с нового устройства\n${s.device}${s.place ? ' · ' + s.place : ''}\n\nЕсли это были не вы — напишите «выйти везде» (в Telegram: /logout_all): все устройства будут отключены.`
    try {
      if (isVk(u.id)) await vkSend(u.id, text.replace('/logout_all', 'выйти везде'))
      else await tgCall('sendMessage', { chat_id: u.id, text })
    } catch {
      /* уведомление не критично */
    }
  }
  return cookieHeader(s.sid)
}
