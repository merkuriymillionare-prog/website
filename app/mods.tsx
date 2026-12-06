'use client'

import { useEffect, useMemo, useState } from 'react'
import { MOD_CATS, MOD_GROUPS, catTitle, type PublicMod } from '@/lib/mods'

const num = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '')}K` : String(n))
const day = (t: number) => new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })

export default function Mods() {
  const [mods, setMods] = useState<PublicMod[] | null>(null)
  const [cat, setCat] = useState('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'new' | 'pop' | 'dl'>('new')
  const [favs, setFavs] = useState<string[] | null>(null)

  useEffect(() => {
    fetch('/api/mods', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => setMods(Array.isArray(j) ? j : []))
      .catch(() => setMods([]))
  }, [])

  useEffect(() => {
    fetch('/api/mods/favs', { cache: 'no-store' }).then((r) => r.json()).then((j) => setFavs(j.auth ? j.ids || [] : null)).catch(() => {})
  }, [])

  const toggleFav = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (favs === null) return void (window.location.href = '/#account')
    const r = await fetch(`/api/mods/${id}/fav`, { method: 'POST' }).then((x) => x.json()).catch(() => null)
    if (r?.ok) setFavs((f) => (r.fav ? [...(f || []), id] : (f || []).filter((x) => x !== id)))
  }

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const m of mods || []) c[m.cat] = (c[m.cat] || 0) + 1
    return c
  }, [mods])

  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (mods || [])
      .filter((m) => (cat === 'all' || (cat === 'fav' ? !!favs?.includes(m.id) : m.cat === cat)) && (!s || `${m.title} ${m.author} ${m.desc}`.toLowerCase().includes(s)))
      .sort((a, b) => (sort === 'new' ? b.createdAt - a.createdAt : sort === 'dl' ? b.downloads - a.downloads : b.views - a.views))
  }, [mods, cat, q, sort, favs])

  return (
    <div className="u-wrap u-page">
      <h1 className="u-page-title">Моды</h1>
      <p className="u-page-sub">Оружие, звуки оружий, погоды, графика, худы и скрипты. Нажми на карточку, чтобы посмотреть описание и скачать.</p>

      <div className="u-mods">
        <aside className="u-mods-side">
          <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>Все моды <i>{mods?.length ?? 0}</i></button>
          {favs !== null && <button className={cat === 'fav' ? 'on' : ''} onClick={() => setCat('fav')}>Избранное <i>{favs.length}</i></button>}
          {MOD_GROUPS.map((g) => (
            <div key={g} className="u-mods-grp">
              <b>{g}</b>
              {MOD_CATS.filter((c) => c.group === g).map((c) => (
                <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.title} {counts[c.id] ? <i>{counts[c.id]}</i> : null}</button>
              ))}
            </div>
          ))}
        </aside>

        <div>
          <div className="u-mods-bar">
            <input className="u-search" placeholder="Поиск модов…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={sort} onChange={(e) => setSort(e.target.value as 'new' | 'pop' | 'dl')} aria-label="Сортировка">
              <option value="new">Новые</option>
              <option value="dl">По скачиваниям</option>
              <option value="pop">По просмотрам</option>
            </select>
          </div>

          {mods === null && <div className="u-empty">Загрузка…</div>}
          {mods && list.length === 0 && <div className="u-empty">{mods.length ? 'Ничего не найдено.' : 'Моды скоро появятся здесь.'}</div>}

          <div className="u-mods-grid">
            {list.map((m) => (
              <article key={m.id} className="u-mod" onClick={() => { window.location.href = `/mods/${m.id}` }}>
                <button className={`fav${favs?.includes(m.id) ? ' on' : ''}`} onClick={(e) => toggleFav(e, m.id)} aria-label="В избранное" title={favs === null ? 'Войди, чтобы сохранять' : 'В избранное'}>{favs?.includes(m.id) ? '★' : '☆'}</button>
                <header><span className="u-mod-ic">{catTitle(m.cat).charAt(0)}</span><b title={m.title}>{m.title}</b><em>{m.author}</em></header>
                <div className="u-mod-img" style={m.images[0] ? { backgroundImage: `url(${m.images[0]})` } : undefined}>{m.images[0] ? '' : catTitle(m.cat)}</div>
                <footer><span>Скачать · {num(m.downloads)} раз(а)</span><span>{day(m.createdAt)}</span><span>{num(m.views)} просм.</span></footer>
              </article>
            ))}
          </div>
        </div>
      </div>

    </div>
  )
}
