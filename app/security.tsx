'use client'

import { useCallback, useEffect, useState } from 'react'

type S = { h: string; created: number; last: number; device: string; place: string; how: string; current?: boolean }
const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (m < 2) return 'сейчас'
  if (m < 60) return `${m} мин назад`
  if (m < 1440) return `${Math.round(m / 60)} ч назад`
  return `${Math.round(m / 1440)} дн назад`
}

/** Безопасность аккаунта: устройства, выход везде, удаление данных */
export default function Security({ onGone }: { onGone: () => void }) {
  const [list, setList] = useState<S[] | null>(null)
  const [msg, setMsg] = useState('')
  const [del, setDel] = useState(false)
  const [word, setWord] = useState('')
  const [pa, setPa] = useState<{ login: string | null; canSet: boolean } | null>(null)
  const [f, setF] = useState({ login: '', cur: '', pw: '' })
  useEffect(() => { fetch('/api/account/password', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then(setPa).catch(() => {}) }, [])
  const savePass = async () => {
    const r = await post('/api/account/password', { login: f.login, current: f.cur, password: f.pw })
    const j = await r.json().catch(() => ({}))
    if (r.ok) { setMsg(pa?.login ? 'Пароль изменён, другие устройства отключены.' : `Готово! Теперь можно входить по логину ${j.login}.`); setPa({ login: j.login, canSet: true }); setF({ login: '', cur: '', pw: '' }); load() }
    else setMsg(j.error || 'Ошибка')
  }

  const load = useCallback(async () => {
    const r = await fetch('/api/account/sessions', { cache: 'no-store' }).catch(() => null)
    if (r?.ok) setList((await r.json()).sessions)
  }, [])
  useEffect(() => { load() }, [load])

  const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const end = async (id: string) => { await post('/api/account/sessions', { id }); setMsg('Устройство отключено.'); load() }
  const all = async () => {
    const r = await post('/api/account/sessions', { all: true }).then((x) => x.json()).catch(() => null)
    setMsg(r?.ended ? `Отключено устройств: ${r.ended}.` : 'Других устройств нет.')
    load()
  }
  const wipe = async () => {
    const r = await post('/api/account/delete', { confirm: word.trim() })
    if (r.ok) onGone()
    else setMsg('Напиши слово УДАЛИТЬ заглавными, чтобы подтвердить.')
  }

  return (
    <div className="u-panel u-sec">
      <h2>Безопасность</h2>
      <p className="u-sec-note">Пароля у тебя нет, а значит и красть нечего: вход идёт через Telegram или VK. Ниже — устройства, на которых открыт аккаунт. Не узнаёшь одно из них — отключи. О входе с нового устройства бот пришлёт сообщение.</p>
      {!list && <p style={{ opacity: 0.6 }}>Загрузка…</p>}
      <ul className="u-sec-list">
        {list?.map((s) => (
          <li key={s.h} className={s.current ? 'cur' : ''}>
            <div>
              <b>{s.device}</b>{s.current && <em> · это устройство</em>}
              <small>{s.place || 'место не определено'} · вход через {s.how} · активность {ago(s.last)}</small>
            </div>
            {!s.current && <button className="u-linkbtn" onClick={() => end(s.h)}>Отключить</button>}
          </li>
        ))}
      </ul>
      <div className="u-sec-pass">
        <h3>Логин и пароль</h3>
        {!pa && <p style={{ opacity: 0.6 }}>Загрузка…</p>}
        {pa && !pa.canSet && <p className="u-sec-note">Пароль можно создать для аккаунта Telegram: вход подтверждается в боте.</p>}
        {pa?.canSet && (
          <>
            <p className="u-sec-note">{pa.login ? <>Логин: <b>{pa.login}</b>. Вход на сайт с паролем всегда подтверждается кнопкой в Telegram-боте.</> : 'Создай логин и пароль: вход с ними подтверждается кнопкой в Telegram-боте, это защищает аккаунт даже при утечке пароля.'}</p>
            {!pa.login && <input className="u-codein small" placeholder="Логин (латиница, цифры, _)" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) })} />}
            {pa.login && <input className="u-codein small" type="password" placeholder="Текущий пароль" value={f.cur} onChange={(e) => setF({ ...f, cur: e.target.value })} />}
            <input className="u-codein small" type="password" placeholder={pa.login ? 'Новый пароль (от 8 символов)' : 'Пароль (от 8 символов)'} value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
            <button className="u-btn" disabled={f.pw.length < 8 || (!pa.login && f.login.length < 3)} onClick={savePass}>{pa.login ? 'Сменить пароль' : 'Создать'}</button>
          </>
        )}
      </div>
      <div className="u-me-act" style={{ marginLeft: 0, marginTop: '1rem' }}>
        <button className="u-btn ghost" onClick={all}>Выйти на всех других устройствах</button>
        <button className="u-btn ghost" onClick={() => setDel(!del)}>Удалить мои данные</button>
      </div>
      {del && (
        <div className="u-sec-del">
          <p>Будут удалены профиль, аватарка, избранное и все входы. Заявки останутся у мастера — они нужны для работы по заказу. Отменить нельзя.</p>
          <input className="u-codein small" placeholder="Напиши УДАЛИТЬ" value={word} onChange={(e) => setWord(e.target.value)} />
          <button className="u-btn" onClick={wipe}>Удалить навсегда</button>
        </div>
      )}
      {msg && <p className="u-toast" key={msg}>{msg}</p>}
    </div>
  )
}
