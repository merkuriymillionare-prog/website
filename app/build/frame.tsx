'use client'

import { useEffect } from 'react'

// Конструктор сборки на отдельной странице /build (и /build/hud).
// Сам конструктор лежит в public/builder/index.html и открывается во весь экран.
export default function BuildFrame({ mode }: { mode: 'full' | 'hud' }) {
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data && e.data.type === 'builder-close') window.location.href = '/'
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', zIndex: 50 }}>
      <iframe
        src={`/builder/index.html?mode=${mode}`}
        title="Конструктор сборки NELACOSTE WORK"
        style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
        allow="clipboard-write"
      />
    </div>
  )
}
