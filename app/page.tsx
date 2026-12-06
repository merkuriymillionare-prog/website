'use client'

import News from './news'
import Security from './security'
import LoginModal from './loginmodal'
import Mods from './mods'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BUILDS as BUNDLED_BUILDS, prepareBuilds, type Build, type RawBuild } from './builds-data'
import { REVIEWS as BUNDLED_REVIEWS, type Review } from './reviews-data'
import { PORTFOLIO } from './portfolio-data'
import { INSTALL_STEPS, INSTALL_VIDEO, youtubeId } from './install-data'
import Lightbox from './lightbox'
import './site.css'

const TG = 'https://t.me/nelacostework?direct'
const DISCORD = 'https://discord.gg/t7fwKMdcu8'
const EMAIL = 'mailto:nelacostework@gmail.com'
const VK = 'https://vk.ru/nelacostework'

type View = 'home' | 'news' | 'builds' | 'mods' | 'hud' | 'prices' | 'install' | 'portfolio' | 'reviews' | 'account'
type Me = { id: string; name: string; username?: string; photo?: string; tgName?: string }
type Prof = { nick?: string; bio?: string; contact?: string; accent?: string; ava?: number }
const ACCENTS = ['#ffffff', '#ff6b81', '#ff9f43', '#feca57', '#1dd1a1', '#48dbfb', '#5f7cff', '#c56cf0']
type MyOrder = { id: string; status: string; final: number; createdAt: number }
const ORDER_STATUS: Record<string, string> = { n: 'Новая', w: 'В работе', p: 'Оплачена', d: 'Готова', x: 'Отклонена' }
const NAV: [View, string][] = [
  ['home', 'Главная'],
  ['news', 'Новости'],
  ['builds', 'Сборки'],
  ['mods', 'Моды'],
  ['hud', 'HUDLoader'],
  ['prices', 'Цены'],
  ['install', 'Установка'],
  ['portfolio', 'Портфолио'],
  ['reviews', 'Отзывы'],
]
const STEPS_BUY: { h: string; p: string; to?: View; builder?: boolean }[] = [
  { h: 'Сборка на заказ', p: 'Собираешь под себя в конструкторе: цвет, худ, радар, лого, графика.', builder: true },
  { h: 'Готовая сборка', p: 'Берёшь из каталога, платишь и получаешь ссылку с инструкцией.', to: 'builds' as View },
  { h: 'RADMIR-HUDLoader', p: 'Разовая оплата 1200 ₽. Лоадер, приватные PNG/PSD и обучение с нуля.', to: 'hud' as View },
  { h: 'Приват-канал', p: 'Все платные сборки сразу и новые HUD’ы, как только они выходят.' },
]
const PRICES = [
  { name: "Сборка SAMP HUD's", note: 'готовый конфиг', val: '300–450 ₽' },
  { name: 'HUD на заказ', note: 'только худ и интерфейсы, без графики · допы +150 ₽', val: '150 ₽' },
  { name: 'Фикс PNG', note: 'починка после обновления', val: '100 ₽' },
  { name: 'RADMIR-HUDLoader', note: 'разовая оплата · без подписки', val: '1 200 ₽', hot: true },
  { name: 'Приват-канал', note: 'все платные сборки сразу', val: 'по запросу' },
]
const FAQ: [string, string][] = [
  ['Сколько стоит сборка на заказ?', 'Сборка на заказ стоит 350 ₽, каждый доп (замена оружия, свой логотип, киоск и т.д.) +150 ₽. Только HUD без графики и плагинов стоит 150 ₽, допы-интерфейсы тоже по 150 ₽. Итоговую цену видно в конструкторе до отправки заявки.'],
  ['Как я получу сборку?', 'После отправки заявки конструктор сам откроет бота, там нужно нажать «Запустить». Когда сборка будет готова, бот пришлёт ссылку и инструкцию в этот же чат.'],
  ['Как оплатить?', 'Я напишу тебе по контакту из заявки, и мы согласуем способ оплаты. Можно заплатить звёздами Telegram прямо в боте. Пока не договорились, платить ничего не нужно.'],
  ['Сколько ждать?', 'Обычно от пары часов до суток. Статус меняется в боте: «в работе», «оплачено», «готово».'],
  ['Как установить сборку?', 'Всё по шагам в разделе «Установка». Если не получилось, напиши в бота, помогу.'],
  ['Сборка вылетает после обновления игры', 'Напиши в Telegram. Фикс PNG стоит 100 ₽ и делается быстро.'],
  ['Можно получить скидку?', 'Да, на последнем шаге конструктора есть поле для промокода. Коды я выкладываю в канале.'],
]
const WHY = [
  { h: 'Без лимитов', p: 'Делай сколько угодно HUD’ов, хоть под разные сервера.' },
  { h: 'Свои исходники', p: 'Отдаю приватные PNG и PSD, правь как хочешь.' },
  { h: 'На связи', p: 'В Telegram обычно отвечаю в течение часа и помогаю с установкой.' },
  { h: 'Обучение с нуля', p: 'Покажу весь путь от установки до готового HUD’а.' },
  { h: 'Чиню после патчей', p: 'Если после патча лоадер ломается, я его чиню и выкладываю фикс.' },
  { h: 'Цена без сюрпризов', p: '1200 ₽ один раз, без подписок и доплат.' },
]

export default function Page() {
  const [view, setView] = useState<View>('home')
  const [menu, setMenu] = useState(false)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [builderMode, setBuilderMode] = useState<'full' | 'hud'>('full')
  const openBuilder = (m: 'full' | 'hud' = 'full') => { window.location.href = m === 'hud' ? '/build/hud' : '/build' }
  const builderRef = useRef<HTMLDivElement>(null)
  const [builds, setBuilds] = useState<Build[]>(BUNDLED_BUILDS)
  const [reviews, setReviews] = useState<Review[]>(BUNDLED_REVIEWS)
  const [filter, setFilter] = useState<'all' | 'free' | 'paid' | 'fav'>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'default' | 'popular' | 'cheap' | 'name'>('default')
  const [favs, setFavs] = useState<string[]>([])
  const [favsLoaded, setFavsLoaded] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [zoom, setZoom] = useState<{ items: { id: string; src: string; title: string }[]; id: string } | null>(null)
  const [videoOn, setVideoOn] = useState(false)
  const [toast, setToast] = useState('')
  const [me, setMe] = useState<Me | null>(null)
  const [prof, setProf] = useState<Prof>({})
  const [setNick, setSetNick] = useState('')
  const [setBio, setSetBio] = useState('')
  const [setContact, setSetContact] = useState('')
  const [setMsg, setSetMsg] = useState('')
  const [setBusy, setSetBusy] = useState(false)
  const avaFile = useRef<HTMLInputElement>(null)
  const [meBot, setMeBot] = useState('')
  const [vkGroup, setVkGroup] = useState('')
  const [meReady, setMeReady] = useState(false)
  const [myOrders, setMyOrders] = useState<MyOrder[] | null>(null)
  const [code, setCode] = useState('')
  const [codeErr, setCodeErr] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [resetTok, setResetTok] = useState('')
  const [myPromo, setMyPromo] = useState<{ code: string; label: string } | null>(null)
  const [promoIn, setPromoIn] = useState('')
  const [promoMsg, setPromoMsg] = useState('')
  const [showTop, setShowTop] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  // свежие сборки и отзывы из админки
  useEffect(() => {
    fetch('/api/builds').then((r) => (r.ok ? r.json() : null)).then((d) => Array.isArray(d) && setBuilds(prepareBuilds(d as RawBuild[]))).catch(() => {})
    fetch('/api/reviews').then((r) => (r.ok ? r.json() : null)).then((d) => Array.isArray(d) && setReviews(d as Review[])).catch(() => {})
  }, [])

  // избранное хранится в браузере
  useEffect(() => {
    try {
      const raw = localStorage.getItem('nw-favs')
      if (raw) {
        const a = JSON.parse(raw)
        if (Array.isArray(a)) setFavs(a.filter((x) => typeof x === 'string'))
      }
    } catch {}
    setFavsLoaded(true)
  }, [])
  useEffect(() => {
    if (!favsLoaded) return
    try { localStorage.setItem('nw-favs', JSON.stringify(favs)) } catch {}
  }, [favs, favsLoaded])

  const applyProf = (p: Prof, u?: Me | null) => {
    setProf(p)
    setSetNick(p.nick || '')
    setSetBio(p.bio || '')
    setSetContact(p.contact || (u?.username ? `@${u.username}` : ''))
  }
  const saveProf = async (patch: Record<string, unknown>, ok = 'Сохранено.') => {
    setSetBusy(true)
    setSetMsg('')
    try {
      const r = await fetch('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const j = await r.json().catch(() => ({}))
      if (j.ok) {
        const m = await fetch('/api/me', { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
        if (m) { setMe(m.user || null); applyProf(m.profile || {}, m.user) }
        setSetMsg(ok)
      } else setSetMsg(j.error === 'bad_image' ? 'Картинка не подошла. Возьми JPG или PNG.' : 'Не удалось сохранить, попробуй ещё раз.')
    } finally {
      setSetBusy(false)
    }
  }
  const pickAvatar = (f?: File | null) => {
    if (!f || !f.type.startsWith('image/')) return
    const url = URL.createObjectURL(f)
    const im = new Image()
    im.onload = () => {
      const S = 256
      const c = document.createElement('canvas')
      c.width = S
      c.height = S
      const x = c.getContext('2d')
      if (!x) return
      const m = Math.min(im.width, im.height)
      x.drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, 0, 0, S, S)
      URL.revokeObjectURL(url)
      saveProf({ avatar: c.toDataURL('image/jpeg', 0.85) }, 'Аватарка обновлена.')
    }
    im.onerror = () => setSetMsg('Не удалось открыть картинку.')
    im.src = url
  }

  // кто вошёл через Telegram
  useEffect(() => {
    fetch('/api/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { setMe(j.user || null); setMeBot(j.bot || ''); setVkGroup(String(j.vkGroup || '')); setMyPromo(j.promo || null); applyProf(j.profile || {}, j.user) })
      .catch(() => {})
      .finally(() => setMeReady(true))
  }, [])
  useEffect(() => {
    if (view !== 'account' || !me) return
    fetch('/api/my-orders', { cache: 'no-store' }).then((r) => r.json()).then((j) => setMyOrders(j.orders || [])).catch(() => setMyOrders([]))
  }, [view, me])
  const refreshMe = async () => {
    setLoginOpen(false)
    setResetTok('')
    const m = await fetch('/api/me', { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
    if (m) { setMe(m.user || null); setMyPromo(m.promo || null); applyProf(m.profile || {}, m.user) }
  }
  // ссылка из бота «задать новый пароль»: /?reset=<токен>
  useEffect(() => {
    const t = new URLSearchParams(location.search).get('reset')
    if (t && /^[0-9a-f]{40}$/.test(t)) { setResetTok(t); setLoginOpen(true) }
  }, [])
  // вход по коду из бота
  const sendCode = async () => {
    setCodeErr('')
    setCodeBusy(true)
    try {
      const r = await fetch('/api/auth/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
      const j = await r.json().catch(() => ({}))
      if (j.ok) {
        setCode('')
        setLoginOpen(false)
        const m = await fetch('/api/me', { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
        if (m) { setMe(m.user || null); setMyPromo(m.promo || null); applyProf(m.profile || {}, m.user) }
      } else setCodeErr(j.error === 'too_many' ? 'Слишком много попыток. Подожди 10 минут.' : j.error === 'no_db' ? 'Вход пока недоступен.' : 'Код неверный или устарел. Получи новый в боте командой /login.')
    } finally {
      setCodeBusy(false)
    }
  }
  const activatePromo = async (remove = false) => {
    setPromoMsg('')
    const r = await fetch('/api/account/promo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(remove ? { remove: true } : { code: promoIn }) })
    const j = await r.json().catch(() => ({}))
    if (j.ok) {
      setMyPromo(remove ? null : { code: j.code, label: j.label })
      setPromoIn('')
      setPromoMsg(remove ? 'Промокод снят.' : `Промокод ${j.code} активирован, скидка применится при заказе.`)
    } else setPromoMsg(j.error === 'used' ? 'Ты уже использовал этот промокод.' : j.error === 'exhausted' ? 'Этот промокод уже закончился.' : 'Такого промокода нет.')
  }
  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    setMe(null)
    setMyOrders(null)
  }

  // плавное появление блоков при прокрутке (один наблюдатель на всё время жизни страницы)
  const ioRef = useRef<IntersectionObserver | null>(null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    ioRef.current = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); ioRef.current?.unobserve(e.target) } }), { threshold: 0.05 })
    return () => { ioRef.current?.disconnect(); ioRef.current = null }
  }, [])
  useEffect(() => {
    const io = ioRef.current
    if (!io) return
    const t = setTimeout(() => document.querySelectorAll('.u-build,.u-review,.u-post,.u-stat,.u-panel,.u-card').forEach((el) => {
      if (el.classList.contains('rv')) return
      el.classList.add('rv')
      io.observe(el)
    }), 30)
    // подстраховка: если что-то не проявилось, показываем всё через 2 секунды
    const f = setTimeout(() => document.querySelectorAll('.rv:not(.in)').forEach((el) => { const r = el.getBoundingClientRect(); if (r.top < window.innerHeight) el.classList.add('in') }), 2000)
    return () => { clearTimeout(t); clearTimeout(f) }
  })

  // мягкая тень-подсветка, которая плавно следует за курсором
  const glowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = glowRef.current
    if (!el || !window.matchMedia('(hover: hover) and (pointer: fine)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let tx = window.innerWidth / 2, ty = window.innerHeight / 3, x = tx, y = ty, raf = 0
    const tick = () => {
      x += (tx - x) * 0.12
      y += (ty - y) * 0.12
      el.style.transform = `translate3d(${x - 300}px, ${y - 300}px, 0)`
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : 0
    }
    const mv = (e: MouseEvent) => { tx = e.clientX; ty = e.clientY; el.style.opacity = '1'; if (!raf) raf = requestAnimationFrame(tick) }
    const out = () => { el.style.opacity = '0' }
    window.addEventListener('mousemove', mv, { passive: true })
    document.addEventListener('mouseleave', out)
    return () => { window.removeEventListener('mousemove', mv); document.removeEventListener('mouseleave', out); cancelAnimationFrame(raf) }
  }, [])

  // вкладка запоминается в адресе (#builds)
  useEffect(() => {
    const h = window.location.hash.replace('#', '') as View
    if (NAV.some(([k]) => k === h) || h === 'account') setView(h)
  }, [])
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
    setMenu(false)
    try { history.replaceState(null, '', view === 'home' ? window.location.pathname : `#${view}`) } catch {}
  }, [view])
  useEffect(() => {
    const on = () => {
      setShowTop(window.scrollY > 700)
      setScrolled(window.scrollY > 24)
    }
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2200)
    return () => clearTimeout(t)
  }, [toast])

  // конструктор сборки: окно поверх страницы (браузер в fullscreen не переводим), блокировка прокрутки, выход по сообщению из iframe
  useEffect(() => {
    if (!builderOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data && e.data.type === 'builder-close') setBuilderOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBuilderOpen(false)
    window.addEventListener('message', onMsg)
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('message', onMsg)
      document.removeEventListener('keydown', onKey)
    }
  }, [builderOpen])

  const activeBuild = builds.find((b) => b.id === active) ?? null
  useEffect(() => {
    if (!activeBuild) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (zoom) return
      if (e.key === 'Escape') setActive(null)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      document.removeEventListener('keydown', onKey)
    }
  }, [activeBuild, zoom])

  const toggleFav = (id: string) => {
    setFavs((f) => {
      const has = f.includes(id)
      setToast(has ? 'Убрано из избранного' : 'Добавлено в избранное')
      return has ? f.filter((x) => x !== id) : [...f, id]
    })
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    let a = builds.filter((b) => {
      if (filter === 'free' && b.price) return false
      if (filter === 'paid' && !b.price) return false
      if (filter === 'fav' && !favs.includes(b.id)) return false
      if (!q) return true
      return (b.title + ' ' + b.name + ' ' + b.tags.join(' ')).toLowerCase().includes(q)
    })
    if (sort === 'popular') a = [...a].sort((x, y) => y.downloads - x.downloads)
    if (sort === 'cheap') a = [...a].sort((x, y) => (x.price ?? 0) - (y.price ?? 0))
    if (sort === 'name') a = [...a].sort((x, y) => x.title.localeCompare(y.title))
    return a
  }, [builds, filter, query, sort, favs])

  const go = (v: View) => setView(v)
  const bgImg = (b: Build) => (b.screenshot ? { backgroundImage: `url(${b.screenshot})` } : { background: b.sky })
  const shots = builds.filter((b) => b.screenshot).map((b) => ({ id: b.id, src: b.screenshot as string, title: b.title }))
  const idx = activeBuild ? shown.findIndex((b) => b.id === activeBuild.id) : -1
  const step = (d: number) => {
    if (!shown.length) return
    const i = idx < 0 ? 0 : (idx + d + shown.length) % shown.length
    setActive(shown[i].id)
  }
  const ytId = youtubeId(INSTALL_VIDEO)

  const buildCard = (b: Build) => (
    <article className="u-build" key={b.id}>
      <div style={{ position: 'relative' }}>
        <button className="img" style={bgImg(b)} onClick={() => setActive(b.id)} aria-label={`Открыть ${b.title}`}>
          <span className={`u-price${b.price ? ' paid' : ''}`}>{b.price ? `${b.price} ₽` : 'Бесплатно'}</span>
        </button>
        <button className={`u-heart${favs.includes(b.id) ? ' on' : ''}`} onClick={() => toggleFav(b.id)} aria-label="В избранное">
          {favs.includes(b.id) ? '♥' : '♡'}
        </button>
      </div>
      <div className="body">
        <h3>{b.title}</h3>
        <div className="u-tags">{b.tags.slice(0, 2).map((t) => <span key={t}>{t}</span>)}</div>
        <div className="foot">
          <span>↓ {b.downloads}</span>
          <button className="u-btn small" onClick={() => setActive(b.id)}>Подробнее</button>
        </div>
      </div>
    </article>
  )

  return (
    <div className="u-root">
      <div className="u-glow" ref={glowRef} aria-hidden="true" />
      {view !== 'home' && <div className="u-bg" key={view} />}

      <header className={`u-head${scrolled || menu ? ' scrolled' : ''}`}>
        <div className="u-head-in">
          <button className="u-logo" onClick={() => go('home')}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/avatar.jpg" alt="" />
            NELACOSTE <b>WORK</b>
          </button>
          <nav className={`u-nav${menu ? ' open' : ''}`}>
            {NAV.map(([k, label]) => (
              <button key={k} className={view === k ? 'on' : ''} onClick={() => go(k)}>
                {label}
              </button>
            ))}
            <button className={`u-acc${view === 'account' ? ' on' : ''}`} onClick={() => (me ? go('account') : (setMenu(false), setCodeErr(''), setLoginOpen(true)))}>
              {me ? (
                <>
                  <span className="u-acc-ava" style={me.photo ? { backgroundImage: `url(${me.photo})` } : undefined}>{me.photo ? '' : me.name.charAt(0).toUpperCase()}</span>
                  {me.name.split(' ')[0]}
                </>
              ) : (
                'Войти'
              )}
            </button>
            <a className="u-btn small" style={{ marginLeft: 8 }} href={TG} target="_blank" rel="noopener noreferrer">
              Написать
            </a>
          </nav>
          <button className="u-burger" onClick={() => setMenu((m) => !m)} aria-label="Меню">
            {menu ? '×' : '☰'}
          </button>
        </div>
      </header>

      <main className="u-main">
        {/* ГЛАВНАЯ */}
        {view === 'home' && (
          <>
            <section className="u-hero brand">
              <div className="u-hero-art" />
              <div className="u-wrap u-hero-text">
                <small>RADMIR RP / HASSLE RP</small>
                <h1>Сборки и HUD’ы для CRMP</h1>
                <p>Готовые сборки: скачал и играешь. Или соберу под тебя: твой цвет, радар, логотип и графика. RADMIR-HUDLoader снимает лимиты на HUD’ы.</p>
                <div className="u-cta">
                  <button className="u-btn big" onClick={() => openBuilder('full')}>Заказать сборку</button>
                  <button className="u-btn big line" onClick={() => go('builds')}>Смотреть каталог</button>
                </div>
              </div>
            </section>
            <div className="u-wrap">
              <div className="u-tiles">
                {([
                  { h: 'Сборка на заказ', p: 'Анкета по шагам: цвет, худ, радар, лого, графика.', img: '/screenshots/nelacoste-the-coolest-modification.webp', builder: true },
                  { h: 'Готовые сборки', p: `${builds.length} сборок: бесплатные и платные.`, img: '/screenshots/invicta-own-crmp.webp', to: 'builds' as View },
                  { h: 'RADMIR-HUDLoader', p: 'Безлимитные HUD’ы, приватные PNG и PSD, обучение.', img: '/screenshots/hatoyama-let-s-take-out-all-the-opps.webp', to: 'hud' as View },
                ] as { h: string; p: string; img: string; to?: View; builder?: boolean }[]).map((t) => (
                  <button key={t.h} className="u-tile" style={{ backgroundImage: `url(${t.img})` }} onClick={() => (t.builder ? openBuilder('full') : go(t.to as View))}>
                    <h3>{t.h}</h3>
                    <p>{t.p}</p>
                    <span className="go">Открыть →</span>
                  </button>
                ))}
              </div>

              <div className="u-panel">
                <h2>Как заказать</h2>
                <p className="u-lead">Есть четыре варианта. Пиши в Telegram или VK, обычно отвечаю в течение часа.</p>
                <div className="u-grid4">
                  {STEPS_BUY.map((s, i) => (
                    <div className="u-card" key={s.h}>
                      <div className="n">{i + 1}</div>
                      <h4>{s.h}</h4>
                      <p>{s.p}</p>
                      {s.builder ? <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 8 }}><a className="more" style={{ margin: 0, padding: 0 }} href="#" onClick={(e) => { e.preventDefault(); openBuilder('full') }}>Сборка →</a><a className="more" style={{ margin: 0, padding: 0 }} href="#" onClick={(e) => { e.preventDefault(); openBuilder('hud') }}>Только HUD →</a></span> : s.to ? <a className="more" href={`#${s.to}`} onClick={(e) => { e.preventDefault(); go(s.to!) }}>Открыть →</a> : <a className="more" href={TG} target="_blank" rel="noopener noreferrer">Написать →</a>}
                    </div>
                  ))}
                </div>
              </div>

              <div className="u-panel">
                <div className="u-stats">
                  <div className="u-stat"><b>100+</b><span>HUD’ов создано клиентами</span></div>
                  <div className="u-stat"><b>&lt; 1 дня</b><span>средний ответ в Telegram</span></div>
                  <div className="u-stat"><b>24/7</b><span>поддержка на связи</span></div>
                </div>
              </div>

              <div className="u-panel">
                <h2>Частые вопросы</h2>
                <div className="u-faq">
                  {FAQ.map(([q, a]) => (
                    <details key={q}>
                      <summary>{q}</summary>
                      <p>{a}</p>
                    </details>
                  ))}
                </div>
              </div>

              <div className="u-bigcta">
                <h2>Собери сборку под себя</h2>
                <p>Цвет, худ, радар, логотип, графика и допы. Отвечаешь на вопросы по шагам и получаешь готовую заявку.</p>
                <div className="u-cta" style={{ justifyContent: 'center' }}>
                  <button className="u-btn big" onClick={() => openBuilder('full')}>Собрать свою сборку</button>
                  <button className="u-btn big ghost" onClick={() => openBuilder('hud')}>Заказать только HUD</button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* СБОРКИ */}
        {view === 'builds' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Сборки</h1>
            <p className="u-page-sub">Готовые сборки на базе RADMIR-HUDLoader. Нажми на скриншот, чтобы посмотреть описание и скачать.</p>
            <div className="u-filters">
              {([['all', 'Все'], ['free', 'Бесплатные'], ['paid', 'Платные'], ['fav', `Избранное${favs.length ? ` (${favs.length})` : ''}`]] as const).map(([k, l]) => (
                <button key={k} className={`u-chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{l}</button>
              ))}
              <input className="u-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск сборки…" />
              <select className="u-input" style={{ flex: '0 0 auto', minWidth: 190 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                <option value="default">Как в каталоге</option>
                <option value="popular">Сначала популярные</option>
                <option value="cheap">Сначала дешёвые</option>
                <option value="name">По названию</option>
              </select>
            </div>
            <div className="u-builds">
              {shown.length ? shown.map(buildCard) : <div className="u-empty">{filter === 'fav' ? 'В избранном пока пусто. Нажми ♡ на карточке сборки.' : 'Ничего не нашлось.'}</div>}
            </div>
          </div>
        )}

        {/* HUDLOADER */}
        {view === 'hud' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">RADMIR-HUDLoader</h1>
            <p className="u-page-sub">Создавай HUD’ы без ограничений: свой радар, интерфейс и стиль. Лоадер снимает лимит на количество HUD’ов и открывает полную кастомизацию.</p>
            <div className="u-two" style={{ marginBottom: 28 }}>
              <div className="u-panel" style={{ margin: 0 }}>
                <h2 style={{ fontSize: 24 }}>С лоадером и без</h2>
                <div className="u-compare" style={{ marginTop: 18 }}>
                  <div className="u-card">
                    <h4>Без лоадера</h4>
                    <ul>
                      <li>Один HUD «как у всех», без своих правок</li>
                      <li>Радар и интерфейс фиксированные</li>
                      <li>Разбираешься в редакторе сам</li>
                    </ul>
                  </div>
                  <div className="u-card yes">
                    <h4>С HUDLoader</h4>
                    <ul>
                      <li>Сколько угодно HUD’ов без лимита</li>
                      <li>Радар, иконки и шрифты под твой стиль</li>
                      <li>Обучение с нуля и поддержка 24/7</li>
                    </ul>
                  </div>
                </div>
              </div>
              <div className="u-buy">
                <div style={{ fontSize: 13, opacity: 0.8, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Полный доступ</div>
                <div className="big">1200 ₽</div>
                <p>Разовая оплата, без подписки. В Telegram обычно отвечаю в течение часа, доступ выдаю после оплаты.</p>
                <div className="u-cta">
                  <a className="u-btn ghost" href={TG} target="_blank" rel="noopener noreferrer">Купить</a>
                  <a className="u-btn line" href={TG} target="_blank" rel="noopener noreferrer">Задать вопрос</a>
                </div>
              </div>
            </div>
            <div className="u-panel">
              <h2>Что входит</h2>
              <div className="u-grid3" style={{ marginTop: 18 }}>
                {[
                  ['Безлимитное создание', 'Сколько угодно уникальных HUD’ов, без ограничений по проектам.'],
                  ['Полная кастомизация', 'Радар, HUD и любые элементы интерфейса под свой стиль.'],
                  ['Удобная разработка', 'Быстрое редактирование, не нужно быть дизайнером.'],
                  ['Приватные PNG', 'Файлы, которых нет в открытом доступе.'],
                  ['PSD-исходники', 'Редактируешь как хочешь, без привязки ко мне.'],
                  ['Обучение и поддержка', 'Полное обучение и поддержка на связи 24/7.'],
                ].map(([h, p]) => (
                  <div className="u-card" key={h}><h4>{h}</h4><p>{p}</p></div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ЦЕНЫ */}
        {view === 'prices' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Цены</h1>
            <p className="u-page-sub">Принимаю оплату в рублях и звёздами Telegram.</p>
            <div className="u-panel">
              <table className="u-table">
                <tbody>
                  {PRICES.map((p) => (
                    <tr key={p.name} className={p.hot ? 'hot' : ''}>
                      <td>{p.name}<small>{p.note}</small></td>
                      <td>{p.val}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="u-cta" style={{ marginTop: 24 }}>
                <button className="u-btn" onClick={() => openBuilder('full')}>Рассчитать сборку</button>
                <button className="u-btn ghost" onClick={() => openBuilder('hud')}>Заказать HUD · 150 ₽</button>
                <a className="u-btn ghost" style={{ border: '1.5px solid var(--line)' }} href={TG} target="_blank" rel="noopener noreferrer">Написать в Telegram</a>
              </div>
            </div>
            <div className="u-panel">
              <h2>Почему выбирают нас</h2>
              <div className="u-grid3" style={{ marginTop: 18 }}>
                {WHY.map((w, i) => (
                  <div className="u-card" key={w.h}><div className="n">{i + 1}</div><h4>{w.h}</h4><p>{w.p}</p></div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* УСТАНОВКА */}
        {view === 'install' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Установка</h1>
            <p className="u-page-sub">Несколько шагов, и сборка в игре.</p>
            <div className="u-two" style={{ alignItems: 'start' }}>
              <div className="u-panel" style={{ margin: 0 }}>
                <ol className="u-steps">
                  {INSTALL_STEPS.map((s) => (
                    <li key={s.title}><b>{s.title}</b><span>{s.text}</span></li>
                  ))}
                </ol>
              </div>
              <div>
                {ytId ? (
                  videoOn ? (
                    <div className="u-video"><iframe src={`https://www.youtube.com/embed/${ytId}?autoplay=1`} allow="autoplay; encrypted-media" allowFullScreen title="Видео-установка" /></div>
                  ) : (
                    <button className="u-video" style={{ backgroundImage: `url(https://i.ytimg.com/vi/${ytId}/hqdefault.jpg)` }} onClick={() => setVideoOn(true)}>
                      <span style={{ fontSize: 56 }}>▶</span>
                    </button>
                  )
                ) : (
                  <div className="u-video"><div><div style={{ fontSize: 44 }}>▶</div><b>Видео пока нет</b><p style={{ opacity: 0.8, fontSize: 14 }}>Пока смотри шаги слева. Если что-то непонятно, напиши, подскажу.</p></div></div>
                )}
                <a className="u-btn" style={{ marginTop: 16 }} href={TG} target="_blank" rel="noopener noreferrer">Написать в Telegram</a>
              </div>
            </div>
          </div>
        )}

        {/* ПОРТФОЛИО */}
        {view === 'portfolio' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Портфолио</h1>
            <p className="u-page-sub">Скриншоты наших сборок и HUD’ов, которые стоят у клиентов в игре.</p>
            <div className="u-gallery">
              {PORTFOLIO.filter((p) => p.src).map((p, i) => (
                <button key={`${p.src}-${i}`} onClick={() => setZoom({ items: PORTFOLIO.filter((x) => x.src).map((x, j) => ({ id: String(j), src: x.src as string, title: x.caption })), id: String(i) })}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.src} alt={p.caption} loading="lazy" />
                  <span>{p.caption}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ОТЗЫВЫ */}
        {view === 'account' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Личный кабинет</h1>
            {!me && (
              <div className="u-panel">
                <h2>Вход через Telegram-бота</h2>
                <p className="u-page-sub" style={{ marginBottom: '1.25rem' }}>
                  Пароль не нужен. Напиши боту /login, он пришлёт кнопку, и сайт откроется уже с твоим аккаунтом. Если кнопка не сработала, введи код из сообщения ниже. После входа контакт в заявке подставится сам, а заказы и промокоды будут в кабинете.
                </p>
                <ol className="u-steps">
                  <li>Открой бота{meBot ? '' : ' (скоро будет доступен)'} и нажми Start{meBot && <>: <a href={`https://t.me/${meBot}?start=login`} target="_blank" rel="noopener noreferrer">@{meBot}</a></>}</li>
                  <li>Он пришлёт кнопку входа и 6 цифр. Если ничего нет, отправь ему <b>/login</b></li>
                  <li>Нажми кнопку или введи код ниже</li>
                </ol>
                <div className="u-codebox">
                  <input
                    className="u-codein"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 6) sendCode() }}
                  />
                  <button className="u-btn" disabled={code.length !== 6 || codeBusy} onClick={sendCode}>{codeBusy ? 'Проверяю…' : 'Войти'}</button>
                </div>
                {codeErr && <p style={{ color: '#ff8a8a', marginTop: '0.75rem' }}>{codeErr}</p>}
                {vkGroup && (
                  <div className="u-vk">
                    <span>Или через VK</span>
                    <div className="u-me-act" style={{ marginLeft: 0 }}>
                      {vkGroup && <a className="u-btn ghost" href={`https://vk.com/write-${vkGroup}`} target="_blank" rel="noopener noreferrer">Код через VK-бота</a>}
                    </div>
                    {vkGroup && <p className="u-page-sub" style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>Напиши сообществу слово «вход», бот пришлёт ссылку и код.</p>}
                  </div>
                )}
              </div>
            )}
            {me && (
              <>
                <div className="u-panel u-me" style={prof.accent ? ({ ['--ua' as string]: prof.accent } as React.CSSProperties) : undefined}>
                  <button className="u-me-ava edit" onClick={() => avaFile.current?.click()} style={me.photo ? { backgroundImage: `url(${me.photo})` } : undefined} aria-label="Сменить аватарку">
                    {me.photo ? '' : me.name.charAt(0).toUpperCase()}
                    <i>Сменить</i>
                  </button>
                  <div>
                    <h2 style={{ marginBottom: 2 }}>{me.name}</h2>
                    <p>{me.username ? `@${me.username}` : `id ${me.id}`}</p>
                    {prof.bio && <p className="u-bio">{prof.bio}</p>}
                  </div>
                  <div className="u-me-act">
                    <button className="u-btn" onClick={() => openBuilder('full')}>Собрать сборку</button>
                    <button className="u-btn ghost" onClick={logout}>Выйти</button>
                  </div>
                </div>
                <div className="u-panel">
                  <h2>Настройки профиля</h2>
                  <input ref={avaFile} type="file" accept="image/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
                  <div className="u-set">
                    <label>Ник на сайте<input className="u-codein small" maxLength={32} placeholder={me.tgName || 'Как к тебе обращаться'} value={setNick} onChange={(e) => setSetNick(e.target.value)} /></label>
                    <label>Контакт по умолчанию<input className="u-codein small" maxLength={80} placeholder="@username или ссылка VK" value={setContact} onChange={(e) => setSetContact(e.target.value)} /></label>
                    <label className="wide">О себе<input className="u-codein small" maxLength={160} placeholder="Например: играю на Radmir, 03 сервер" value={setBio} onChange={(e) => setSetBio(e.target.value)} /></label>
                  </div>
                  <div className="u-set-row">
                    <span>Цвет профиля</span>
                    <div className="u-sw">
                      {ACCENTS.map((c) => <button key={c} className={(prof.accent || ACCENTS[0]) === c ? 'on' : ''} style={{ background: c }} aria-label={c} onClick={() => saveProf({ accent: c }, 'Цвет сохранён.')} />)}
                    </div>
                  </div>
                  <div className="u-me-act" style={{ marginLeft: 0, marginTop: '1rem' }}>
                    <button className="u-btn" disabled={setBusy} onClick={() => saveProf({ nick: setNick, bio: setBio, contact: setContact })}>{setBusy ? 'Сохраняю…' : 'Сохранить'}</button>
                    <button className="u-btn ghost" onClick={() => avaFile.current?.click()}>Загрузить аватарку</button>
                    {prof.ava && <button className="u-btn ghost" onClick={() => saveProf({ avatar: null }, 'Вернули аватарку из Telegram.')}>Убрать свою</button>}
                  </div>
                  {setMsg && <p className="u-toast" key={setMsg}>{setMsg}</p>}
                </div>
                <Security onGone={() => { setMe(null); setMyOrders(null) }} />
                <div className="u-panel">
                  <h2>Промокод</h2>
                  {myPromo ? (
                    <p style={{ marginTop: '0.5rem' }}>Активен: <b>{myPromo.code}</b> ({myPromo.label}). Применится автоматически к следующему заказу. <button className="u-linkbtn" onClick={() => activatePromo(true)}>Снять</button></p>
                  ) : (
                    <p style={{ marginTop: '0.5rem', opacity: 0.8 }}>Введи код, и скидка применится сама при заказе. Код можно активировать и в боте: <b>/promo КОД</b>.</p>
                  )}
                  <div className="u-codebox" style={{ marginTop: '1rem' }}>
                    <input className="u-codein small" placeholder="КОД" value={promoIn} onChange={(e) => setPromoIn(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20))} onKeyDown={(e) => { if (e.key === 'Enter' && promoIn.length >= 3) activatePromo() }} />
                    <button className="u-btn" disabled={promoIn.length < 3} onClick={() => activatePromo()}>Активировать</button>
                  </div>
                  {promoMsg && <p style={{ marginTop: '0.75rem' }}>{promoMsg}</p>}
                </div>
                <div className="u-panel">
                  <h2>Мои заказы</h2>
                  {myOrders === null && <p>Загружаю…</p>}
                  {myOrders && !myOrders.length && <p>Пока заказов нет. Собери свою сборку в конструкторе, и она появится здесь.</p>}
                  <div className="u-orders">
                    {(myOrders || []).map((o) => (
                      <div className="u-order" key={o.id}>
                        <b>№{o.id}</b>
                        <span>{ORDER_STATUS[o.status] || o.status}</span>
                        <span>{o.final} ₽</span>
                        <small>{new Date(o.createdAt).toLocaleDateString('ru-RU')}</small>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {view === 'news' && <News />}
        {view === 'mods' && <Mods />}

        {view === 'reviews' && (
          <div className="u-wrap u-page">
            <h1 className="u-page-title">Отзывы</h1>
            <p className="u-page-sub">Что пишут те, кто пользуется HUDLoader и ставил наши сборки.</p>
            <div className="u-reviews">
              {reviews.map((r, i) => (
                <div className="u-review" key={`${r.name}-${i}`}>
                  <div className="stars">{'★'.repeat(Math.max(0, Math.min(5, r.stars)))}{'☆'.repeat(5 - Math.max(0, Math.min(5, r.stars)))}</div>
                  <p>{r.text}</p>
                  <div className="u-who">
                    <div className="u-ava" style={r.avatar ? { backgroundImage: `url(${r.avatar})` } : undefined}>{r.avatar ? '' : r.name.charAt(0).toUpperCase()}</div>
                    <div><b>{r.name}</b><small>{r.role}</small></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      <footer className="u-foot">
        <div className="u-wrap u-foot-in">
          <div>
            <h4>NELACOSTE WORK</h4>
            <p>© NELACOSTE WORK. Игровые сборки RADMIR RP / HASSLE RP. NELACOSTE WORK не связана с RADMIR, коммерческая деятельность компании соответствует политике RADMIR RP.</p>
          </div>
          <div className="u-foot-links">
            <a href={TG} target="_blank" rel="noopener noreferrer">Telegram</a>
            <a href={VK} target="_blank" rel="noopener noreferrer">VK</a>
            <a href={DISCORD} target="_blank" rel="noopener noreferrer">Discord</a>
            <a href={EMAIL}>Почта</a>
          </div>
        </div>
      </footer>

      {/* окно сборки */}
      {activeBuild && (
        <div className="u-modal" onClick={(e) => e.target === e.currentTarget && setActive(null)}>
          <div className="u-modal-box" role="dialog" aria-label={activeBuild.title}>
            <button className="u-modal-x" onClick={() => setActive(null)} aria-label="Закрыть">×</button>
            <button className="u-modal-img" style={bgImg(activeBuild)} onClick={() => activeBuild.screenshot && setZoom({ items: shots, id: activeBuild.id })} aria-label="Увеличить" />
            <div className="u-modal-info">
              <div className="u-tags">
                <span>{activeBuild.price ? `${activeBuild.price} ₽` : 'Бесплатно'}</span>
                {activeBuild.tags.map((t) => <span key={t}>{t}</span>)}
              </div>
              <h3>{activeBuild.title}</h3>
              <p style={{ color: 'var(--ink-2)', fontSize: 14 }}>{activeBuild.desc}</p>
              <ul>{activeBuild.details.map((d) => <li key={d}>{d}</li>)}</ul>
              <div className="u-modal-btns">
                <a className="u-btn" href={activeBuild.download || TG} target="_blank" rel="noopener noreferrer">{activeBuild.price ? 'Купить' : 'Скачать'}</a>
                {activeBuild.review && <a className="u-btn ghost" style={{ border: '1.5px solid var(--line)' }} href={activeBuild.review} target="_blank" rel="noopener noreferrer">Обзор</a>}
                <button className="u-btn ghost" style={{ border: '1.5px solid var(--line)' }} onClick={() => toggleFav(activeBuild.id)}>{favs.includes(activeBuild.id) ? 'В избранном' : 'В избранное'}</button>
              </div>
              <div className="u-modal-nav">
                <button className="u-btn small ghost" style={{ border: '1.5px solid var(--line)' }} onClick={() => step(-1)}>‹ Пред.</button>
                <button className="u-btn small ghost" style={{ border: '1.5px solid var(--line)' }} onClick={() => step(1)}>След. ›</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {builderOpen && (
        <div className="u-builder" ref={builderRef}>
          <iframe key={builderMode} src={`/builder/index.html?mode=${builderMode}`} title="Конструктор сборки" onLoad={(e) => e.currentTarget.focus()} />
        </div>
      )}

      {zoom && <Lightbox items={zoom.items} currentId={zoom.id} onSelect={(id) => setZoom({ ...zoom, id })} onClose={() => setZoom(null)} />}
      {loginOpen && !me && <LoginModal bot={meBot} vkGroup={vkGroup} resetToken={resetTok} onClose={() => setLoginOpen(false)} onDone={refreshMe} />}
      {toast && <div className="u-toast">{toast}</div>}
      {showTop && <button className="u-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Наверх">↑</button>}
    </div>
  )
}
