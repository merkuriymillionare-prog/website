'use client'

import { useEffect, useRef, useState } from 'react'

type Mode = 'login' | 'register' | 'code' | 'reset'
const post = (url: string, body: object) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))

/** Окно входа: логин+пароль (с подтверждением в Telegram-боте), регистрация, вход по коду, сброс пароля */
export default function LoginModal({ bot, vkGroup, resetToken, onClose, onDone }: { bot: string; vkGroup: string; resetToken: string; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'login')
  const [login, setLogin] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState<null | { id: string; kind: 'login' | 'register'; link?: string }>(null)
  const [done, setDone] = useState('')
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const poll = (id: string) => {
    if (timer.current) clearInterval(timer.current)
    const until = Date.now() + 15 * 60000
    timer.current = setInterval(async () => {
      if (Date.now() > until) { stop(); setErr('Время вышло. Начни заново.'); return }
      const r = await fetch('/api/auth/poll?id=' + id, { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
      if (!r) return
      if (r.status === 'ok') { stop(); onDone() }
      else if (r.status === 'denied') { stop(); setErr(r.why || 'Вход отклонён.') }
      else if (r.status === 'gone') { stop(); setErr('Запрос устарел. Начни заново.') }
    }, 2000)
  }
  const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; setWait(null) }

  const submit = async () => {
    setErr('')
    setBusy(true)
    try {
      if (mode === 'login') {
        const { ok, j } = await post('/api/auth/password', { login, password: pw })
        if (!ok) return setErr(j.error || 'Ошибка входа.')
        setWait({ id: j.id, kind: 'login' })
        poll(j.id)
      } else if (mode === 'register') {
        if (pw !== pw2) return setErr('Пароли не совпадают.')
        const { ok, j } = await post('/api/auth/register', { login, password: pw })
        if (!ok) return setErr(j.error || 'Ошибка регистрации.')
        setWait({ id: j.id, kind: 'register', link: j.link })
        poll(j.id)
      } else if (mode === 'code') {
        const { ok, j } = await post('/api/auth/code', { code })
        if (ok && j.ok) return onDone()
        setErr(j.error === 'too_many' ? 'Слишком много попыток. Подожди 10 минут.' : 'Код неверный или устарел. Получи новый в боте командой /login.')
      } else {
        if (pw !== pw2) return setErr('Пароли не совпадают.')
        const { ok, j } = await post('/api/auth/reset', { token: resetToken, password: pw })
        if (!ok) return setErr(j.error || 'Не получилось.')
        setDone(`Пароль изменён. Логин: ${j.login}. Теперь войди с новым паролем.`)
        setPw(''); setPw2(''); setLogin(j.login)
        setMode('login')
        history.replaceState(null, '', location.pathname)
      }
    } finally { setBusy(false) }
  }
  const can = mode === 'code' ? code.length === 6 : mode === 'login' ? !!login && !!pw : mode === 'register' ? !!login && pw.length >= 8 && !!pw2 : pw.length >= 8 && !!pw2
  const on = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && can && !busy) submit() }
  const title = mode === 'register' ? 'Создать аккаунт' : mode === 'reset' ? 'Новый пароль' : 'С возвращением'
  const sub = mode === 'register' ? 'Придумай логин и пароль. Аккаунт создастся после подтверждения в Telegram-боте.'
    : mode === 'reset' ? 'Придумай новый пароль. Все устройства будут отключены.'
    : mode === 'code' ? 'Отправь боту /login и введи 6 цифр из сообщения.'
    : 'Войди, чтобы сохранять моды, писать комментарии и видеть свои заказы.'

  return (
    <div className="u-modal u-login-wrap" onClick={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true">
      <div className="u-login">
        <button className="u-login-x" onClick={onClose} aria-label="Закрыть">×</button>
        <div className="u-login-brand"><i /> <b>nelacoste</b> <span>×</span> <b>work</b></div>
        <h2>{title}</h2>
        <p className="u-login-sub">{sub}</p>
        {mode !== 'reset' && !wait && (
          <div className="u-login-tabs">
            {([['login', 'Вход'], ['register', 'Регистрация'], ['code', 'По коду']] as Array<[Mode, string]>).map(([k, t]) => (
              <button key={k} className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setErr(''); setDone('') }}>{t}</button>
            ))}
          </div>
        )}
        {done && <p className="u-login-ok">{done}</p>}

        {wait ? (
          <div className="u-login-wait">
            <div className="u-login-spin" />
            {wait.kind === 'login' ? (
              <>
                <b>Подтверди вход в Telegram</b>
                <p>Бот прислал сообщение «Это вы?». Нажми «✅ Это я», и сайт откроется сам.</p>
                {bot && <a className="u-login-go alt" href={`https://t.me/${bot}`} target="_blank" rel="noopener noreferrer">Открыть бота</a>}
              </>
            ) : (
              <>
                <b>Осталось подтвердить в боте</b>
                <p>Открой бота и нажми Start. Аккаунт создастся, и сайт войдёт сам.</p>
                <a className="u-login-go" href={wait.link} target="_blank" rel="noopener noreferrer">Открыть Telegram-бота</a>
              </>
            )}
            <button className="u-login-back" onClick={stop}>Отмена</button>
          </div>
        ) : (
          <>
            {mode === 'code' ? (
              <>
                <label className="u-login-l">Код из бота</label>
                <input className="u-login-in" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} placeholder="6 цифр" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={on} />
              </>
            ) : (
              <>
                {mode !== 'reset' && (<><label className="u-login-l">Логин</label>
                  <input className="u-login-in" autoComplete="username" autoCapitalize="none" autoFocus placeholder="твой логин" value={login} onChange={(e) => setLogin(e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24))} onKeyDown={on} /></>)}
                <label className="u-login-l" style={{ marginTop: '.9rem' }}>{mode === 'reset' ? 'Новый пароль' : 'Пароль'}</label>
                <input className="u-login-in" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="••••••••" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={on} />
                {mode !== 'login' && (<>
                  <label className="u-login-l" style={{ marginTop: '.9rem' }}>Повтори пароль</label>
                  <input className="u-login-in" type="password" autoComplete="new-password" placeholder="••••••••" value={pw2} onChange={(e) => setPw2(e.target.value)} onKeyDown={on} />
                  <p className="u-login-hint">От 8 символов, не только цифры.</p>
                </>)}
              </>
            )}
            {err && <p className="u-login-err">{err}</p>}
            <button className="u-login-go" disabled={!can || busy} onClick={submit}>{busy ? 'Подожди…' : mode === 'register' ? 'Зарегистрироваться' : mode === 'reset' ? 'Сохранить пароль' : 'Войти'}</button>
            {mode === 'login' && <p className="u-login-how">Забыл пароль? Отправь боту <b>/resetpass</b>. Вход подтверждается кнопкой в Telegram.</p>}
            <div className="u-login-sep" />
            <p className="u-login-foot">
              {mode === 'login' ? <>Нет аккаунта? <button className="u-login-lnk" onClick={() => { setMode('register'); setErr('') }}>Регистрация</button></> : mode === 'register' ? <>Уже есть аккаунт? <button className="u-login-lnk" onClick={() => { setMode('login'); setErr('') }}>Войти</button></> : null}
              {vkGroup && mode !== 'reset' && <> · <a href={`https://vk.com/write-${vkGroup}`} target="_blank" rel="noopener noreferrer">через VK</a></>}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
