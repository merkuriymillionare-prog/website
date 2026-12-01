'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toWebp } from './admin-utils'

type Order = { id: string; text: string; contact: string; total: number; discount: number; final: number; promo?: string; status: string; createdAt: number; clientChat?: string; tgId?: string; reviewId?: string }
type BotReview = { id: string; orderId: string; name: string; stars: number; text: string; shown: boolean; createdAt: number; chat: string }
type Promo = { code: string; type: 'percent' | 'fixed'; value: number; max: number; off?: boolean; used: number }
type Stats = { orders: number; open: number; done: number; revenue: number; subs: number; bans: number; users: number }
type User = { id: string; name: string; username?: string; firstSeen: number; lastSeen: number; logins: number; orders: number; spent: number; banned: boolean }
type LogRow = { t: number; k: string; m: string }
type Post = { id: string; text: string; image?: string; pinned?: boolean; createdAt: number; likes: number; views: number }
type Data = { db: boolean; orders: Order[]; reviews: BotReview[]; promos: Promo[]; posts: Post[]; users: User[]; logs: LogRow[]; stats: Stats | null; error?: string }

export type PanelView = 'orders' | 'bot' | 'promos' | 'posts' | 'users' | 'logs'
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

export default function Panel({ view, say, onLogout }: { view: PanelView; say: Say; onLogout: () => void }) {
  const [d, setD] = useState<Data | null>(null)
  const [filter, setFilter] = useState('open')
  const [busy, setBusy] = useState('')
  const [np, setNp] = useState({ code: '', type: 'percent', value: '10', max: '' })
  const [pd, setPd] = useState<{ id?: string; text: string; image?: string; pinned: boolean }>({ text: '', pinned: false })
  const [upl, setUpl] = useState(false)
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
                <details>
                  <summary>Текст заявки</summary>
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
