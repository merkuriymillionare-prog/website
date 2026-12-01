import type { Metadata } from 'next'
import BuildFrame from './frame'

export const metadata: Metadata = {
  title: 'Конструктор сборки — NELACOSTE WORK',
  description: 'Собери свою сборку для RADMIR CRMP: цвет, худ, радар, логотип, графика и допы.',
}

export default async function BuildPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams
  return <BuildFrame mode={mode === 'hud' ? 'hud' : 'full'} />
}
