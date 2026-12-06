'use client'

import { useCallback, useEffect, useState } from 'react'
import { catTitle, type PublicMod } from '@/lib/mods'
import '../../site.css'

type Cm = { id: string; name: string; photo?: string; text: string; createdAt: number; mine: boolean }
const num = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '')}K` : String(n))
const when = (t: number) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function View({ mod }: { mod: PublicMod }) {
  const [img, setImg] = useState(0)
  const [me, setMe] = useState<{ name: string } | null | undefined>(undefined)
  const [fav, setFav] = useState(false)
  const [cms, setCms] = useState<Cm[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)

  const loadCms = useCallback(() => {
    fetch(`/api/mods/${mod.id}/comments`, { cache: 'no-store' }).then((r) => r.json()).then((j) => setCms(j.comments || [])).catch(() => {})
  }, [mod.id])

  useEffect(() => {
    fetch(`/api/mods/${mod.id}/view`, { method: 'POST' }).catch(() => {})
    fetch('/api/me', { cache: 'no-store' }).then((r) => r.json()).then((j) => setMe(j.user || null)).catch(() => setMe(null))
    fetch('/api/mods/favs', { cache: 'no-store' }).then((r) => r.json()).then((j) => setFav((j.ids || []).includes(mod.id))).catch(() => {})
    loadCms()
  }, [mod.id, loadCms])

  const toggleFav = async () => {
    if (!me) return void (window.location.href = '/#account')
    const r = await fetch(`/api/mods/${mod.id}/fav`, { method: 'POST' }).then((x) => x.json()).catch(() => null)
    if (r?.ok) setFav(r.fav)
  }
  const send = async () => {
    setBusy(true)
    setErr('')
    const r = await fetch(`/api/mods/${mod.id}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }).then((x) => x.json()).catch(() => null)
    setBusy(false)
    if (r?.ok) { setText(''); loadCms() }
    else setErr(r?.error === 'too_many' ? 'Слишком часто, подожди минуту.' : r?.error === 'short' ? 'Напиши хотя бы пару слов.' : r?.error === 'banned' ? 'Комментарии для тебя закрыты.' : 'Не получилось отправить.')
  }
  const del = async (id: string) => {
    await fetch(`/api/mods/${mod.id}/comments?cid=${id}`, { method: 'DELETE' }).catch(() => {})
    loadCms()
  }
  const share = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch {}
  }

  return (
    <div className="u-root u-mp">
      <header className="u-mp-top">
        <a href="/#mods">← Все моды</a>
        <a href="/" className="u-mp-brand">NELACOSTE <span>WORK</span></a>
      </header>
      <div className="u-wrap u-page">
        <div className="u-mp-grid">
          <div className="u-modal-gal">
            {mod.images.length > 0 ? <div className="u-modal-main" style={{ backgroundImage: `url(${mod.images[img] || mod.images[0]})` }} /> : <div className="u-modal-main u-mod-img">{catTitle(mod.cat)}</div>}
            {mod.images.length > 1 && (
              <div className="u-modal-th">
                {mod.images.map((im, i) => <button key={im} className={i === img ? 'on' : ''} style={{ backgroundImage: `url(${im})` }} onClick={() => setImg(i)} aria-label={`Фото ${i + 1}`} />)}
              </div>
            )}
          </div>
          <div className="u-modal-body">
            <span className="u-mod-cat">{catTitle(mod.cat)}</span>
            <h1 className="u-mp-title">{mod.title}</h1>
            <p className="u-mod-meta">{mod.author} · {new Date(mod.createdAt).toLocaleDateString('ru-RU')} · скачали {num(mod.downloads)} · просмотров {num(mod.views)}</p>
            {mod.desc && <p className="u-mod-desc">{mod.desc}</p>}
            <div className="u-mp-act">
              {mod.hasLink ? <a className="u-btn big" href={`/api/mods/${mod.id}/dl`}>Скачать</a> : <p className="u-mod-meta">Ссылка на скачивание пока не добавлена.</p>}
              <button className={`u-btn ghost${fav ? ' on' : ''}`} onClick={toggleFav}>{fav ? 'В избранном' : 'В избранное'}</button>
              <button className="u-btn ghost" onClick={share}>{copied ? 'Скопировано' : 'Поделиться'}</button>
            </div>
            {me === null && <p className="u-mod-meta">Чтобы сохранять моды и писать комментарии, <a href="/#account">войди на сайте</a>.</p>}
          </div>
        </div>

        <section className="u-panel u-mp-cm">
          <h2>Комментарии {cms.length > 0 && <small>{cms.length}</small>}</h2>
          {me ? (
            <div className="u-mp-form">
              <textarea className="u-codein small" rows={3} maxLength={500} placeholder="Что думаешь о моде? Работает ли на твоей сборке?" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="u-me-act" style={{ marginLeft: 0 }}>
                <button className="u-btn" disabled={busy || text.trim().length < 2} onClick={send}>{busy ? 'Отправляю…' : 'Отправить'}</button>
                <span className="u-mod-meta">{text.length}/500</span>
              </div>
              {err && <p style={{ color: '#ff8a8a' }}>{err}</p>}
            </div>
          ) : me === null ? (
            <p className="u-mod-meta">Писать комментарии могут только вошедшие на сайте. <a href="/#account">Войти</a></p>
          ) : null}
          {cms.length === 0 && <p className="u-mod-meta" style={{ marginTop: '1rem' }}>Комментариев пока нет.</p>}
          <div className="u-mp-list">
            {cms.map((c) => (
              <div key={c.id} className="u-mp-c">
                <div className="u-ava" style={c.photo ? { backgroundImage: `url(${c.photo})` } : undefined}>{c.photo ? '' : c.name.charAt(0).toUpperCase()}</div>
                <div>
                  <b>{c.name}</b> <small>{when(c.createdAt)}</small>
                  <p>{c.text}</p>
                  {c.mine && <button className="u-link" onClick={() => del(c.id)}>Удалить</button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
