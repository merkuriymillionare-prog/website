import { NextResponse } from 'next/server'
import bundled from '../../../data/reviews.json'
import { readData } from '@/lib/server/storage'
import { dbOn, listReviews } from '@/lib/server/db'

// Публичный список отзывов: сначала отзывы клиентов из бота (с аватаркой и именем из Telegram),
// потом отзывы из админки (data/reviews.json). При сбое базы показываем только вторые.
export const dynamic = 'force-dynamic'

async function fromBot() {
  if (!dbOn()) return []
  try {
    return (await listReviews(100))
      .filter((r) => r.shown && r.text)
      .map((r) => ({
        name: r.name,
        role: 'Клиент · сборка на заказ',
        text: r.text,
        stars: r.stars,
        avatar: r.avatar ? `/api/avatar/${r.id}` : undefined,
      }))
  } catch {
    return []
  }
}

export async function GET() {
  let rest: unknown[]
  try {
    const { data } = await readData('reviews')
    rest = Array.isArray(data) ? data : []
  } catch {
    rest = bundled as unknown[]
  }
  return NextResponse.json([...(await fromBot()), ...rest], { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' } })
}
