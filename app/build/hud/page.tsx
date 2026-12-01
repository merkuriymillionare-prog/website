import type { Metadata } from 'next'
import BuildFrame from '../frame'

export const metadata: Metadata = {
  title: 'Заказать HUD — NELACOSTE WORK',
  description: 'Только худ и интерфейсы без графики: цвет, обводка, радар, логотип и допы.',
}

export default function BuildHudPage() {
  return <BuildFrame mode="hud" />
}
