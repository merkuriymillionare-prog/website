'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toWebp } from './admin-utils'
import { MOD_CATS, catTitle } from '@/lib/mods'

type Order = { id: string; text: string; contact: string; total: number; discount: number; final: number; promo?: string; status: string; createdAt: number; clientChat?: string; tgId?: string; reviewId?: string }
type BotReview = { id: string; orderId: string; name: string; stars: number; text: string; shown: boolean; createdAt: number; chat: string }
type Promo = { code: string; type: 'percent' | 'fixed'; value: number; max: number; off?: boolean; used: number }
type Stats = { orders: number; open: number; done: number; revenue: number; subs: number; bans: number; users: number }
type User = { id: string; name: string; username?: string; firstSeen: number; lastSeen: number; logins: number; orders: number; spent: number; banned: boolean }
type ModRow = { id: string; title: string; cat: string; author: string; desc: string; images: string[]; link: string; shown: boolean; createdAt: number; downloads: number; views: number; baseDownloads?: number }
type LogRow = { t: number; k: string; m: string }
type Post = { id: string; text: string; image?: string; pinned?: boolean; createdAt: number; likes: number; views: number }
type Data = { db: boolean; orders: Order[]; reviews: BotReview[]; promos: Promo[]; posts: Post[]; mods: ModRow[]; users: User[]; logs: LogRow[]; stats: Stats | null; error?: string }

export type PanelView = 'orders' | 'bot' | 'promos' | 'posts' | 'mods' | 'users' | 'logs'
type Say = (kind: 'ok' | 'err', text: string) => void

const STATUS: Record<string, { t: string; c: string }> = {
  n: { t: 'Новая', c: 'new' },
  w: { t: 'В работе', c: 'work' },
  p: { t: 'Оплачено', c: 'paid' },
  d: { t: 'Готово', c: 'done' },
  x: { t: 'Отменена', c: 'cancel' },
}
const FILTERS: Array<{ id: string; t: string; f: (o: Order) => boolean }> = [
  { id: 'open', t: 'Открытые', f: (o) => ['n', 'w', 'p'].includes(o.status) },
  { id: 'done', t: 'Готовые', f: (o) => o.status === 'd' },
  { id: 'x', t: 'Отменённые', f: (o) => o.status === 'x' },
  { id: 'all', t: 'Все', f: () => true },
]

const LOGK: Record<string, string> = { register: 'Регистрация', login: 'Вход', order: 'Заявка', pay: 'Оплата', status: 'Статус', ban: 'Бан', admin: 'Админка', post: 'Пост', review: 'Отзыв', promo: 'Промокод', error: 'Ошибка' }
const fmt = (t: number) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; json: T & { error?: string } }> {
  const r = await fetch(url, { ...init, cache: 'no-store' })
  return { ok: r.ok, json: (await r.json().catch(() => ({}))) as T & { error?: string } }
}
const post = (body: Record<string, unknown>) => api<{ notified?: boolean }>('/api/admin/panel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const tgLink = (c: string) => {
  const m = c.match(/(?:t\.me\/|@)([A-Za-z0-9_]{4,32})/)
  return m ? `https://t.me/${m[1]}` : null
}


// Разбор текста заявки из конструктора: цвет, рамка, радар, лого и т.д. показываем сразу, без открытия текста
const SPEC_KEYS: Array<[string, string]> = [
  ['Обводка худа', 'Рамка'],
  ['Радар', 'Радар'],
  ['Лого сервера', 'Лого'],
  ['Графика', 'Графика'],
  ['Прицел', 'Прицел'],
  ['Кулак \\(фист\\)', 'Кулак'],
  ['Пушки в худе', 'Пушки'],
  ['Пожелания', 'Пожелания'],
]
function parseSpec(text: string) {
  const line = (k: string) => (text.match(new RegExp(`^${k}: (.*)$`, 'm')) || [])[1]?.trim() || ''
  const colorLine = line('Цвет')
  const hex = (colorLine.match(/#[0-9a-fA-F]{6}/) || [])[0] || ''
  const rgb = (colorLine.match(/RGB ([\d, ]+)/) || [])[1] || ''
  const items = SPEC_KEYS.map(([k, label]) => ({ label, value: line(k) })).filter((x) => x.value && x.value !== '—' && x.value !== 'не выбран')
  const extras = line('Допы')
  const weapons = (text.match(/Пушки в худе \(выбранные номера\):\n((?:  .*\n?)+)/) || [])[1]?.trim().split('\n').map((x) => x.trim()) || []
  const hud = /^Заказ HUD/.test(text)
  return { hex, rgb, colorLine, items, extras: extras && extras !== 'нет' ? extras.split('; ') : [], weapons, hud, frame: Number(line('Обводка худа').match(/^\d+/)?.[0]) || 0, logo: Number(line('Лого сервера').match(/^\d+/)?.[0]) || 0 }
}
const URL_RE2 = /(https?:\/\/[^\s<>"]+)/g
function Lk({ t }: { t: string }) {
  return <>{t.split(URL_RE2).map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow">{p.length > 48 ? p.slice(0, 46) + '…' : p}</a> : <span key={i}>{p}</span>))}</>
}
function Spec({ text }: { text: string }) {
  const s = parseSpec(text)
  return (
    <div className="adm-spec">
      <div className="adm-spec-color">
        <i style={{ background: s.hex || 'transparent' }} />
        <div>
          <b>{s.hex ? s.hex.toUpperCase() : s.colorLine || 'Цвет не указан'}</b>
          <small>{s.rgb ? `RGB ${s.rgb}` : s.hud ? 'Только HUD' : ' '}{s.hex && <button className="adm-copy" onClick={() => navigator.clipboard?.writeText(s.hex.toUpperCase())}>копировать</button>}</small>
        </div>
        {s.hud && <span className="pill work">HUD</span>}
      </div>
      <div className="adm-spec-grid">
        {s.frame > 0 && (
          <div className="adm-spec-img">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/builder/img/frames/${s.frame}.png`} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            <small>Рамка №{s.frame}</small>
          </div>
        )}
        {s.logo > 0 && (
          <div className="adm-spec-img">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/builder/img/logos/${s.logo}.png`} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            <small>Лого №{s.logo}</small>
          </div>
        )}
        {s.items.filter((x) => !['Рамка', 'Лого'].includes(x.label) || !/^\d+$/.test(x.value.split(' ')[0])).map((x) => (
          <div key={x.label}><small>{x.label}</small><span><Lk t={x.value} /></span></div>
        ))}
        {s.items.filter((x) => ['Рамка', 'Лого'].includes(x.label) && /^\d+$/.test(x.value.split(' ')[0]) && x.value.split(' ').length > 1).map((x) => (
          <div key={x.label + 'l'}><small>{x.label} (ссылка)</small><span><Lk t={x.value.split(' ').slice(1).join(' ')} /></span></div>
        ))}
      </div>
      {s.weapons.length > 0 && (
        <div className="adm-spec-list"><small>Пушки в худе</small>{s.weapons.map((w, i) => <span key={i}><Lk t={w} /></span>)}</div>
      )}
      {s.extras.length > 0 && (
        <div className="adm-spec-list"><small>Допы</small>{s.extras.map((w, i) => <span key={i}><Lk t={w} /></span>)}</div>
      )}
    </div>
  )
}

export default function Panel({ view, say, onLogout }: { view: PanelView; say: Say; onLogout: () => void }) {
  const [d, setD] = useState<Data | null>(null)
  const [filter, setFilter] = useState('open')
  const [busy, setBusy] = useState('')
  const [np, setNp] = useState({ code: '', type: 'percent', value: '10', max: '' })
  const [pd, setPd] = useState<{ id?: string; text: string; image?: string; pinned: boolean }>({ text: '', pinned: false })
  const [upl, setUpl] = useState(false)
  const blankMod = { title: '', cat: 'deagle', author: '', desc: '', link: '', images: [] as string[], shown: true, baseDownloads: '' }
  const [md, setMd] = useState<typeof blankMod & { id?: string }>(blankMod)
  const modFile = useRef<HTMLInputElement>(null)
  const fileUp = useRef<HTMLInputElement>(null)
  const [fup, setFup] = useState<number | null>(null)
  const [cmOpen, setCmOpen] = useState('')
  const [cmList, setCmList] = useState<Array<{ id: string; name: string; text: string; createdAt: number }>>([])
  const [q, setQ] = useState('')
  const [lk, setLk] = useState('all')
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const r = await api<Data>('/api/admin/panel')
    if (r.json.error && !r.ok) {
      if (/вход/i.test(r.json.error)) return onLogout()
      return say('err', r.json.error)
    }
    setD(r.json)
  }, [say, onLogout])
  useEffect(() => {
    load()
  }, [load])

  const act = async (key: string, body: Record<string, unknown>, okText: string) => {
    setBusy(key)
    const r = await post(body)
    setBusy('')
    if (!r.ok) return say('err', r.json.error || 'Не получилось.')
    say('ok', okText + (r.json.notified ? ' Клиент уведомлён в боте.' : ''))
    load()
  }

  const pickImage = async (f: File | undefined | null) => {
    if (!f) return
    if (!f.type.startsWith('image/')) return say('err', 'Нужна картинка (PNG, JPG или WebP).')
    setUpl(true)
    try {
      const blob = await toWebp(f, 1280)
      const r = await fetch('/api/admin/post-image', { method: 'POST', body: blob })
      const j = (await r.json().catch(() => ({}))) as { path?: string; error?: string }
      if (!r.ok || !j.path) throw new Error(j.error || 'Не удалось загрузить картинку.')
      setPd((x) => ({ ...x, image: j.path }))
    } catch (e) {
      say('err', e instanceof Error ? e.message : 'Не удалось загрузить картинку.')
    } finally {
      setUpl(false)
    }
  }

  const uploadModFile = async (f: File | undefined | null) => {
    if (!f) return
    if (f.size > 25 * 1024 * 1024) return say('err', 'Файл больше 25 МБ. Загрузи его на диск и вставь ссылку.')
    const CH = 512 * 1024
    const total = Math.max(1, Math.ceil(f.size / CH))
    let id = ''
    setFup(0)
    try {
      for (let i = 0; i < total; i++) {
        const r = await fetch('/api/admin/modfile', {
          method: 'POST',
          headers: { 'x-idx': String(i), 'x-total': String(total), 'x-size': String(f.size), 'x-id': id, 'x-name': encodeURIComponent(f.name) },
          body: f.slice(i * CH, (i + 1) * CH),
        })
        const j = (await r.json().catch(() => ({}))) as { id?: string; path?: string; error?: string }
        if (!r.ok || !j.id) throw new Error(j.error || 'Не удалось загрузить файл.')
        id = j.id
        setFup(Math.round(((i + 1) / total) * 100))
        if (j.path) setMd((x) => ({ ...x, link: j.path! }))
      }
      say('ok', 'Файл загружен, ссылка подставлена.')
    } catch (e) {
      say('err', e instanceof Error ? e.message : 'Не удалось загрузить файл.')
    } finally {
      setFup(null)
    }
  }
  const showComments = async (id: string) => {
    if (cmOpen === id) return setCmOpen('')
    const r = await post({ a: 'mod_comments', id })
    setCmList(((r.json as unknown as { comments?: typeof cmList }).comments) || [])
    setCmOpen(id)
  }

  const pickModImages = async (files: FileList | null) => {
    if (!files?.length) return
    setUpl(true)
    try {
      const added: string[] = []
      for (const f of Array.from(files).slice(0, 6)) {
        if (!f.type.startsWith('image/')) continue
        const blob = await toWebp(f, 1280)
        const r = await fetch('/api/admin/post-image', { method: 'POST', body: blob })
        const j = (await r.json().catch(() => ({}))) as { path?: string; error?: string }
        if (!r.ok || !j.path) throw new Error(j.error || 'Не удалось загрузить картинку.')
        added.push(j.path)
      }
      setMd((x) => ({ ...x, images: [...x.images, ...added].slice(0, 6) }))
    } catch (e) {
      say('err', e instanceof Error ? e.message : 'Не удалось загрузить картинку.')
    } finally {
      setUpl(false)
    }
  }

  if (!d) return <div className="adm-empty big">Загрузка…</div>
  if (!d.db)
    return (
      <div className="adm-empty big">
        База не подключена. Подключи Upstash Redis в Vercel (инструкция в README), тогда здесь появятся заявки, отзывы из бота и промокоды.
      </div>
    )

  const s = d.stats!
  const list = d.orders.filter(FILTERS.find((f) => f.id === filter)!.f)

  return (
    <div className="adm-panel">
      <div className="adm-stats">
        <div><b>{s.open}</b><span>открытых заявок</span></div>
        <div><b>{s.done}</b><span>выполнено</span></div>
        <div><b>{money(s.revenue)}</b><span>выручка (выполненные)</span></div>
        <div><b>{s.users}</b><span>зарегистрировано</span></div>
        <div><b>{s.subs}</b><span>подписчиков бота</span></div>
      </div>

      {view === 'orders' && (
        <section className="adm-sec">
          <div className="adm-sec-h">
            <h2>Заявки</h2>
            <div className="adm-chips">
              {FILTERS.map((f) => (
                <button key={f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
                  {f.t} <i>{d.orders.filter(f.f).length}</i>
                </button>
              ))}
              <button className="adm-ghost" onClick={load}>Обновить</button>
            </div>
          </div>
          {list.length === 0 && <div className="adm-empty">Здесь пока пусто</div>}
          {list.map((o) => {
            const st = STATUS[o.status] ?? STATUS.n
            const link = tgLink(o.contact)
            return (
              <article key={o.id} className={`adm-order st-${st.c}`}>
                <header>
                  <b className="oid">№{o.id}</b>
                  <span className={`pill ${st.c}`}>{st.t}</span>
                  <span className="muted">{fmt(o.createdAt)}</span>
                  <span className="sum">
                    {money(o.final)}
                    {o.promo && <small> · {o.promo} −{money(o.discount)}</small>}
                  </span>
                </header>
                <div className="adm-order-meta">
                  <span>{link ? <a href={link} target="_blank" rel="noopener noreferrer">{o.contact} ↗</a> : o.contact}</span>
                  <span className={o.clientChat ? 'ok' : 'warn'}>{o.clientChat ? '● в боте' : '○ не запускал бота'}</span>
                  {o.tgId && <span className="ok">вошёл через Telegram</span>}
                  {o.reviewId && <span className="ok">★ оставил отзыв</span>}
                </div>
                <Spec text={o.text} />
                <details>
                  <summary>Полный текст заявки</summary>
                  <pre>{o.text}</pre>
                </details>
                <div className="adm-order-btns">
                  {(['w', 'p', 'd', 'x'] as const).map((k) => (
                    <button key={k} className={`adm-ghost${o.status === k ? ' cur' : ''}`} disabled={o.status === k || busy === o.id + k} onClick={() => act(o.id + k, { a: 'status', id: o.id, status: k }, `Заявка №${o.id}: ${STATUS[k].t}.`)}>
                      {STATUS[k].t}
                    </button>
                  ))}
                </div>
              </article>
            )
          })}
          <p className="adm-note">Статус «В работе», «Оплачено», «Готово», «Отменена» сразу сообщается клиенту в бот, если он его запускал. Саму сборку отправляй кнопкой «Отправить сборку клиенту» в боте.</p>
        </section>
      )}


      {view === 'users' && (
        <section className="adm-sec">
          <div className="adm-sec-h">
            <h2>Клиенты <span className="muted">{d.users.length}</span></h2>
            <div className="adm-chips">
              <input className="adm-input adm-search" placeholder="Поиск по имени, нику, id" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="adm-ghost" onClick={load}>Обновить</button>
            </div>
          </div>
          {d.users.length === 0 && <div className="adm-empty">Пока никто не входил. Клиент появится здесь после входа на сайт через бота (/login).</div>}
          {d.users
            .filter((u) => !q.trim() || `${u.name} ${u.username ?? ''} ${u.id}`.toLowerCase().includes(q.trim().toLowerCase()))
            .map((u) => (
              <article key={u.id} className={`adm-user${u.banned ? ' banned' : ''}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="adm-ava" src={`/api/avatar/${u.id}`} alt="" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
                <div className="adm-user-main">
                  <b>{u.name}</b>
                  <span className="muted">{u.username ? `@${u.username} · ` : ''}id {u.id}</span>
                </div>
                <div className="adm-user-meta">
                  <span title="Регистрация">с {fmt(u.firstSeen)}</span>
                  <span title="Последний вход">был {fmt(u.lastSeen)}</span>
                  <span>входов: {u.logins}</span>
                </div>
                <div className="adm-user-num"><b>{u.orders}</b><span>заказов</span></div>
                <div className="adm-user-num"><b>{money(u.spent)}</b><span>оплачено</span></div>
                {u.banned && <span className="pill cancel">в бане</span>}
                <div className="adm-promo-btns">
                  {u.username && <a className="adm-ghost" href={`https://t.me/${u.username}`} target="_blank" rel="noopener noreferrer">Telegram ↗</a>}
                  <button className={`adm-ghost${u.banned ? '' : ' danger'}`} disabled={busy === u.id} onClick={() => (u.banned || confirm(`Заблокировать ${u.name}?`)) && act(u.id, { a: 'user_ban', id: u.id, banned: !u.banned }, u.banned ? 'Разбанен.' : 'Заблокирован.')}>{u.banned ? 'Разбанить' : 'В бан'}</button>
                </div>
              </article>
            ))}
        </section>
      )}

      {view === 'logs' && (
        <section className="adm-sec">
          <div className="adm-sec-h">
            <h2>Журнал событий</h2>
            <div className="adm-chips">
              {[['all', 'Все'], ['register', 'Регистрации'], ['login', 'Входы'], ['order', 'Заявки'], ['pay', 'Оплаты'], ['admin', 'Админка'], ['ban', 'Баны']].map(([id, t]) => (
                <button key={id} className={lk === id ? 'on' : ''} onClick={() => setLk(id)}>{t}</button>
              ))}
              <button className="adm-ghost" onClick={load}>Обновить</button>
            </div>
          </div>
          {d.logs.filter((l) => lk === 'all' || l.k === lk).length === 0 && <div className="adm-empty">Записей пока нет</div>}
          <div className="adm-log">
            {d.logs.filter((l) => lk === 'all' || l.k === lk).map((l, i) => (
              <div key={i} className={`adm-log-row k-${l.k}`}>
                <span className="t">{new Date(l.t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                <span className="k">{LOGK[l.k] ?? l.k}</span>
                <span className="m">{l.m}</span>
              </div>
            ))}
          </div>
          <p className="adm-note">Хранятся последние 500 событий. Неверные пароли и коды админки тоже видны здесь.</p>
        </section>
      )}

      {view === 'posts' && (
        <section className="adm-sec">
          <div className="adm-sec-h"><h2>Посты на сайте</h2><button className="adm-ghost" onClick={load}>Обновить</button></div>
          <div className="adm-compose">
            <textarea className="adm-input" rows={5} maxLength={4000} placeholder="Что нового? Анонс сборки, акция, новость…" value={pd.text} onChange={(e) => setPd({ ...pd, text: e.target.value })} />
            {pd.image && (
              <div className="adm-compose-img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pd.image} alt="" />
                <button className="adm-ghost danger" onClick={() => setPd({ ...pd, image: undefined })}>Убрать картинку</button>
              </div>
            )}
            <div className="adm-compose-row">
              <button className="adm-ghost" disabled={upl} onClick={() => fileRef.current?.click()}>{upl ? 'Загружаю…' : 'Картинка'}</button>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = '' }} />
              <label className="adm-check"><input type="checkbox" checked={pd.pinned} onChange={(e) => setPd({ ...pd, pinned: e.target.checked })} /> Закрепить сверху</label>
              <span className="adm-grow" />
              {pd.id && <button className="adm-ghost" onClick={() => setPd({ text: '', pinned: false })}>Отмена</button>}
              <button className="btn btn-primary" disabled={(!pd.text.trim() && !pd.image) || busy === 'post' || upl} onClick={async () => { await act('post', { a: 'post_save', ...pd }, pd.id ? 'Пост обновлён.' : 'Пост опубликован.'); setPd({ text: '', pinned: false }) }}>
                {pd.id ? 'Сохранить правки' : 'Опубликовать'}
              </button>
            </div>
          </div>
          {d.posts.length === 0 && <div className="adm-empty">Постов пока нет. Первый пост появится на сайте в разделе «Новости».</div>}
          {d.posts.map((p) => (
            <article key={p.id} className="adm-post">
              {p.image && /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.image} alt="" />}
              <div className="adm-post-body">
                <div className="adm-post-meta">
                  {p.pinned && <span className="pill new">закреплён</span>}
                  <span className="muted">{fmt(p.createdAt)}</span>
                  <span className="muted">лайков {p.likes} · просмотров {p.views}</span>
                </div>
                <p>{p.text || <em className="muted">без текста</em>}</p>
                <div className="adm-order-btns">
                  <button className="adm-ghost" onClick={() => { setPd({ id: p.id, text: p.text, image: p.image, pinned: !!p.pinned }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Править</button>
                  <button className="adm-ghost" disabled={busy === p.id} onClick={() => act(p.id, { a: 'post_save', id: p.id, text: p.text, image: p.image, pinned: !p.pinned }, p.pinned ? 'Откреплён.' : 'Закреплён.')}>{p.pinned ? 'Открепить' : 'Закрепить'}</button>
                  <button className="adm-ghost danger" disabled={busy === p.id} onClick={() => confirm('Удалить пост?') && act(p.id, { a: 'post_del', id: p.id }, 'Пост удалён.')}>Удалить</button>
                </div>
              </div>
            </article>
          ))}
        </section>
      )}

      {view === 'mods' && (
        <section className="adm-sec">
          <div className="adm-sec-h"><h2>Моды</h2><button className="adm-ghost" onClick={load}>Обновить</button></div>
          <div className="adm-compose">
            <div className="adm-mod-grid">
              <label>Название<input className="adm-input" maxLength={90} value={md.title} onChange={(e) => setMd({ ...md, title: e.target.value })} placeholder="Например: Звуки AK-47 из CS" /></label>
              <label>Категория
                <select className="adm-input" value={md.cat} onChange={(e) => setMd({ ...md, cat: e.target.value })}>
                  {MOD_CATS.map((c) => <option key={c.id} value={c.id}>{c.group} / {c.title}</option>)}
                </select>
              </label>
              <label>Автор<input className="adm-input" maxLength={40} value={md.author} onChange={(e) => setMd({ ...md, author: e.target.value })} placeholder="NELACOSTE" /></label>
              <label>Ссылка на скачивание<input className="adm-input" value={md.link} onChange={(e) => setMd({ ...md, link: e.target.value })} placeholder="https://… или загрузи файл ниже" /></label>
              <label>Уже скачано (стартовое число)<input className="adm-input" inputMode="numeric" value={md.baseDownloads} onChange={(e) => setMd({ ...md, baseDownloads: e.target.value.replace(/\D/g, '') })} placeholder="0" /></label>
            </div>
            <label className="adm-lbl">Описание<textarea className="adm-input" rows={4} maxLength={3000} value={md.desc} onChange={(e) => setMd({ ...md, desc: e.target.value })} placeholder="Что внутри, как ставить, совместимость" /></label>
            {md.images.length > 0 && (
              <div className="adm-mod-imgs">
                {md.images.map((im, i) => (
                  <div key={im}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={im} alt="" />
                    <span>{i === 0 ? 'обложка' : ''}</span>
                    <button onClick={() => setMd({ ...md, images: md.images.filter((x) => x !== im) })} aria-label="Убрать">×</button>
                  </div>
                ))}
              </div>
            )}
            <div className="adm-compose-row">
              <button className="adm-ghost" disabled={upl || md.images.length >= 6} onClick={() => modFile.current?.click()}>{upl ? 'Загружаю…' : 'Картинки (до 6)'}</button>
              <button className="adm-ghost" disabled={fup !== null} onClick={() => fileUp.current?.click()}>{fup !== null ? `Файл ${fup}%` : 'Загрузить файл (до 25 МБ)'}</button>
              <input ref={fileUp} type="file" hidden onChange={(e) => { uploadModFile(e.target.files?.[0]); e.target.value = '' }} />
              <input ref={modFile} type="file" accept="image/*" multiple hidden onChange={(e) => { pickModImages(e.target.files); e.target.value = '' }} />
              <label className="adm-check"><input type="checkbox" checked={md.shown} onChange={(e) => setMd({ ...md, shown: e.target.checked })} /> Показывать на сайте</label>
              <span className="adm-grow" />
              {md.id && <button className="adm-ghost" onClick={() => setMd(blankMod)}>Отмена</button>}
              <button className="btn btn-primary" disabled={!md.title.trim() || busy === 'mod' || upl} onClick={async () => { await act('mod', { a: 'mod_save', ...md }, md.id ? 'Мод обновлён.' : 'Мод добавлен.'); setMd(blankMod) }}>
                {md.id ? 'Сохранить правки' : 'Добавить мод'}
              </button>
            </div>
          </div>
          {d.mods.length === 0 && <div className="adm-empty">Модов пока нет. Добавь первый: он появится на сайте во вкладке «Моды».</div>}
          {d.mods.map((m) => (
            <article key={m.id} className={`adm-post${m.shown ? '' : ' hidden'}`}>
              {m.images[0] && /* eslint-disable-next-line @next/next/no-img-element */ <img src={m.images[0]} alt="" />}
              <div className="adm-post-body">
                <div className="adm-post-meta">
                  <span className="pill new">{catTitle(m.cat)}</span>
                  {!m.shown && <span className="pill cancel">скрыт</span>}
                  <span className="muted">{fmt(m.createdAt)}</span>
                  <span className="muted">скачали {m.downloads} · просмотров {m.views}</span>
                </div>
                <p><b>{m.title}</b> <span className="muted">· {m.author}</span></p>
                <div className="adm-order-btns">
                  <button className="adm-ghost" onClick={() => { setMd({ id: m.id, title: m.title, cat: m.cat, author: m.author, desc: m.desc, link: m.link, images: m.images, shown: m.shown, baseDownloads: m.baseDownloads ? String(m.baseDownloads) : '' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Править</button>
                  <a className="adm-ghost" href={`/mods/${m.id}`} target="_blank" rel="noopener noreferrer">Страница ↗</a>
                  <button className="adm-ghost" disabled={busy === m.id} onClick={() => act(m.id, { a: 'mod_toggle', id: m.id }, m.shown ? 'Скрыт с сайта.' : 'Показан на сайте.')}>{m.shown ? 'Скрыть' : 'Показать'}</button>
                  <button className="adm-ghost" onClick={() => showComments(m.id)}>{cmOpen === m.id ? 'Скрыть комментарии' : 'Комментарии'}</button>
                  <button className="adm-ghost danger" disabled={busy === m.id} onClick={() => confirm('Удалить мод?') && act(m.id, { a: 'mod_del', id: m.id }, 'Мод удалён.')}>Удалить</button>
                </div>
                {cmOpen === m.id && (
                  <div className="adm-spec-list" style={{ marginTop: '.6rem' }}>
                    {cmList.length === 0 && <span className="muted">Комментариев нет</span>}
                    {cmList.map((c) => (
                      <span key={c.id}><b>{c.name}</b> <small>{fmt(c.createdAt)}</small>: {c.text}{' '}
                        <button className="adm-ghost danger" onClick={async () => { await post({ a: 'mod_comment_del', cid: c.id }); setCmList((l) => l.filter((x) => x.id !== c.id)) }}>удалить</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </section>
      )}

      {view === 'bot' && (
        <section className="adm-sec">
          <div className="adm-sec-h"><h2>Отзывы из бота</h2><button className="adm-ghost" onClick={load}>Обновить</button></div>
          {d.reviews.length === 0 && <div className="adm-empty">Отзывов пока нет. Они приходят после того, как клиент оценит готовую сборку в боте.</div>}
          <div className="adm-rv-grid">
            {d.reviews.map((r) => (
              <article key={r.id} className={`adm-rv${r.shown ? '' : ' hidden'}`}>
                <div className="adm-rv-top">
                  <div className="avatar">{r.name.charAt(0).toUpperCase() || '?'}</div>
                  <div><b>{r.name}</b><small>заявка №{r.orderId} · {fmt(r.createdAt)}</small></div>
                  <span className="stars">{'★'.repeat(r.stars)}<i>{'★'.repeat(5 - r.stars)}</i></span>
                </div>
                <p>{r.text || <em className="muted">без текста</em>}</p>
                <button className={r.shown ? 'adm-ghost' : 'btn btn-primary'} disabled={busy === r.id} onClick={() => act(r.id, { a: 'review', id: r.id, shown: !r.shown }, r.shown ? 'Скрыт с сайта.' : 'Показан на сайте.')}>
                  {r.shown ? 'Скрыть с сайта' : 'Показать на сайте'}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      {view === 'promos' && (
        <section className="adm-sec">
          <div className="adm-sec-h"><h2>Промокоды</h2><button className="adm-ghost" onClick={load}>Обновить</button></div>
          <form
            className="adm-promo-new"
            onSubmit={(e) => {
              e.preventDefault()
              act('new', { a: 'promo_add', code: np.code, type: np.type, value: np.value, max: np.max }, `Промокод ${np.code.toUpperCase()} создан.`).then(() => setNp({ ...np, code: '' }))
            }}
          >
            <input className="adm-input" placeholder="КОД" value={np.code} maxLength={20} onChange={(e) => setNp({ ...np, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })} />
            <div className="sm-seg">
              <button type="button" className={np.type === 'percent' ? 'on' : ''} onClick={() => setNp({ ...np, type: 'percent' })}>%</button>
              <button type="button" className={np.type === 'fixed' ? 'on' : ''} onClick={() => setNp({ ...np, type: 'fixed' })}>₽</button>
            </div>
            <input className="adm-input" type="number" min={1} placeholder="Скидка" value={np.value} onChange={(e) => setNp({ ...np, value: e.target.value })} />
            <input className="adm-input" type="number" min={0} placeholder="Лимит (0 — без)" value={np.max} onChange={(e) => setNp({ ...np, max: e.target.value })} />
            <button className="btn btn-primary" type="submit" disabled={np.code.length < 3 || busy === 'new'}>Создать</button>
          </form>
          {d.promos.length === 0 && <div className="adm-empty">Промокодов нет</div>}
          {d.promos.map((p) => (
            <div key={p.code} className={`adm-promo${p.off ? ' off' : ''}`}>
              <b>{p.code}</b>
              <span>−{p.type === 'percent' ? `${p.value}%` : money(p.value)}</span>
              <span className="muted">использован {p.used}{p.max ? ` из ${p.max}` : ''}</span>
              <span className={`pill ${p.off ? 'cancel' : 'done'}`}>{p.off ? 'выключен' : 'работает'}</span>
              <div className="adm-promo-btns">
                <button className="adm-ghost" disabled={busy === p.code} onClick={() => act(p.code, { a: 'promo_toggle', code: p.code }, p.off ? 'Промокод включён.' : 'Промокод выключен.')}>{p.off ? 'Включить' : 'Выключить'}</button>
                <button className="adm-ghost danger" disabled={busy === p.code} onClick={() => confirm(`Удалить промокод ${p.code}?`) && act(p.code, { a: 'promo_del', code: p.code }, 'Промокод удалён.')}>Удалить</button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
