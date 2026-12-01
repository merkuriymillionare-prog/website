'use client'

import { useEffect, useRef, useState } from 'react'

type Post = { id: string; text: string; image?: string; pinned?: boolean; createdAt: number; likes: number; views: number; liked: boolean }

const URL_RE = /(https?:\/\/[^\s<>"]+)/g
function Linkify({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

const when = (t: number) => {
  const d = new Date(t)
  const diff = Date.now() - t
  if (diff < 60_000) return 'только что'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} мин назад`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ч назад`
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
const num = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '')}K` : String(n))

function Card({ p, onChange }: { p: Post; onChange: (p: Post) => void }) {
  const ref = useRef<HTMLElement>(null)
  const seen = useRef(false)
  const [busy, setBusy] = useState(false)

  // просмотр засчитывается, когда пост показан на экране
  useEffect(() => {
    const el = ref.current
    if (!el || seen.current) return
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !seen.current) {
        seen.current = true
        io.disconnect()
        fetch(`/api/posts/${p.id}/view`, { method: 'POST' })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => j?.ok && onChange({ ...p, views: j.views }))
          .catch(() => {})
      }
    }, { threshold: 0.5 })
    io.observe(el)
    return () => io.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id])

  const like = async () => {
    if (busy) return
    setBusy(true)
    onChange({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }) // сразу показываем, потом сверяем с сервером
    try {
      const r = await fetch(`/api/posts/${p.id}/like`, { method: 'POST' })
      const j = await r.json()
      if (j?.ok) onChange({ ...p, liked: j.liked, likes: j.likes, views: j.views })
      else onChange(p)
    } catch {
      onChange(p)
    }
    setBusy(false)
  }

  return (
    <article className={`u-post${p.pinned ? ' pinned' : ''}`} ref={ref}>
      <header>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/avatar.jpg" alt="" />
        <div>
          <b>NELACOSTE WORK</b>
          <small>{p.pinned && '📌 Закреплено · '}{when(p.createdAt)}</small>
        </div>
      </header>
      {p.text && <p className="u-post-text"><Linkify text={p.text} /></p>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {p.image && <img className="u-post-img" src={p.image} alt="" loading="lazy" />}
      <footer>
        <button className={`u-like${p.liked ? ' on' : ''}`} onClick={like} aria-pressed={p.liked} aria-label="Нравится">
          <span>{p.liked ? '♥' : '♡'}</span> {num(p.likes)}
        </button>
        <span className="u-views" title="Просмотры">👁 {num(p.views)}</span>
      </footer>
    </article>
  )
}

export default function News() {
  const [posts, setPosts] = useState<Post[] | null>(null)
  useEffect(() => {
    fetch('/api/posts', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { posts: [] }))
      .then((j) => setPosts(Array.isArray(j.posts) ? j.posts : []))
      .catch(() => setPosts([]))
  }, [])
  return (
    <div className="u-wrap u-page">
      <h1 className="u-page-title">Новости</h1>
      <p className="u-page-sub">Анонсы новых сборок, акции и обновления. Ставь ♥, чтобы не потерять.</p>
      <div className="u-feed">
        {posts === null && <p className="u-feed-empty">Загрузка…</p>}
        {posts?.length === 0 && <p className="u-feed-empty">Пока тут тихо. Скоро появятся первые новости.</p>}
        {posts?.map((p) => (
          <Card key={p.id} p={p} onChange={(np) => setPosts((l) => l && l.map((x) => (x.id === np.id ? np : x)))} />
        ))}
      </div>
    </div>
  )
}
