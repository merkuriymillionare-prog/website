'use client'

import { useCallback, useEffect, useState } from 'react'
import type { DcCfg, DcEvent, DcGuild, DcMember, Rule } from '@/lib/server/discord'

type Say = (kind: 'ok' | 'err', text: string) => void
type Data = { lite: { active: boolean; error: string; appId: string; appName: string; tokenBad: boolean } | null; db: boolean; secret: boolean; webhook: boolean; lastSeen: number; guilds: DcGuild[]; cfg: DcCfg | null; members: DcMember[]; pending: number; log: DcEvent[] }
type RK = keyof DcCfg['rules']
type Sub = 'channels' | 'rules' | 'general' | 'auto' | 'members' | 'actions' | 'log'

const RULES: Array<[RK, string, string]> = [
  ['links', 'Ссылки', 'Любые ссылки, кроме разрешённых доменов'],
  ['invites', 'Инвайты', 'Приглашения на другие Discord-серверы'],
  ['badlinks', 'Опасные сайты', 'Список доменов-скамеров, удаляются всегда'],
  ['images', 'Картинки', 'Вложения-изображения'],
  ['files', 'Файлы', 'Любые прикреплённые файлы'],
  ['words', 'Слова', 'Запрещённые слова и фразы'],
  ['caps', 'КАПС', 'Много заглавных букв'],
  ['spam', 'Флуд', 'Много сообщений за короткое время'],
  ['mentions', 'Массовые @', 'Слишком много упоминаний в одном сообщении'],
  ['emoji', 'Эмодзи', 'Больше N эмодзи в одном сообщении'],
  ['dupes', 'Повторы', 'Одно и то же сообщение несколько раз подряд'],
]
const SHORT: Record<RK, string> = { links: 'Ссылки', invites: 'Инвайты', badlinks: 'Опасные', images: 'Картинки', files: 'Файлы', words: 'Слова', caps: 'КАПС', spam: 'Флуд', mentions: '@@', emoji: 'Эмодзи', dupes: 'Повторы' }
const day = 86400000
const age = (t: number) => (t ? Math.max(0, Math.floor((Date.now() - t) / day)) + ' дн' : '—')

export default function DiscordTab({ say }: { say: Say }) {
  const [d, setD] = useState<Data | null>(null)
  const [gid, setGid] = useState('')
  const [cfg, setCfg] = useState<DcCfg | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sub, setSub] = useState<Sub>('channels')
  const [q, setQ] = useState('')
  const [reason, setReason] = useState('')
  const [logQ, setLogQ] = useState('')
  const [roles, setRoles] = useState<string[]>([])
  const [act, setAct] = useState({ kind: 'say', user: '', minutes: 10, count: 10, reason: '', channel: '', text: '', role: '' })

  const load = useCallback(async (g: string, keepCfg = false) => {
    const r = await fetch('/api/admin/discord' + (g ? `?guild=${g}` : ''), { cache: 'no-store' })
    const j = (await r.json()) as Data
    setD(j)
    if (!keepCfg) { setCfg(j.cfg); setDirty(false) }
    if (!g && j.guilds?.[0]) { setGid(j.guilds[0].id); load(j.guilds[0].id) }
  }, [])
  useEffect(() => { load('') }, [load])
  useEffect(() => {
    const t = setInterval(() => load(gid, true), 15000)
    return () => clearInterval(t)
  }, [gid, load])

  const post = async (body: object) => {
    setBusy(true)
    try {
      const r = await fetch('/api/admin/discord', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guild: gid, ...body }) })
      const j = await r.json()
      if (!r.ok) { say('err', j.error || 'Ошибка'); return false }
      return j
    } finally { setBusy(false) }
  }
  const save = async () => {
    const j = await post({ a: 'cfg', cfg })
    if (j) {
      setDirty(false)
      const notes: string[] = j.notes || []
      say(j.automodOk === false ? 'err' : 'ok', notes.length ? notes.join(' ') : 'Сохранено. Бот подхватит настройки в течение 2 минут.')
    }
  }
  const send = async (a: object, okText?: string) => { const j = await post({ a: 'act', ...a }); if (j) { say('ok', okText || (j.done ? 'Готово, выполнено в Discord.' : 'Команда в очереди, бот выполнит её за ~15 секунд.')); load(gid, true) } }

  if (!d) return <div className="adm-body"><p className="dc-note">Загрузка…</p></div>
  if (!d.db) return <div className="adm-body"><p className="dc-note">Нужна база (Upstash Redis), чтобы управлять Discord-ботом.</p></div>
  const g = d.guilds.find((x) => x.id === gid)
  const lite = d.lite?.active
  const online = lite ? !d.lite?.error : d.lastSeen && Date.now() - d.lastSeen < 600000
  const FULL = ['images', 'files', 'caps', 'dupes', 'emoji']
  const patch = (fn: (c: DcCfg) => void) => { setCfg((c) => { if (!c) return c; const n = JSON.parse(JSON.stringify(c)); fn(n); return n }); setDirty(true) }
  const rule = (c: DcCfg, k: RK) => c.rules[k] as Rule & Record<string, any>
  const cell = (c: DcCfg, k: RK, ch: string) => { const r = rule(c, k); return r.on && (r.all || r.channels.includes(ch)) }
  const toggle = (k: RK, ch: string) => patch((c) => {
    const r = rule(c, k)
    if (r.on && r.all) { r.all = false; r.channels = (g?.channels || []).map((x) => x.id).filter((x) => x !== ch) }
    else if (r.channels.includes(ch)) r.channels = r.channels.filter((x: string) => x !== ch)
    else { r.channels = [...r.channels, ch]; r.all = false }
    r.on = r.all || r.channels.length > 0
  })
  const colAll = (k: RK, on: boolean) => patch((c) => { const r = rule(c, k); r.on = on; r.all = on; if (!on) r.channels = [] })
  const rowAll = (ch: string) => patch((c) => {
    const full = RULES.every(([k]) => cell(c, k, ch))
    for (const [k] of RULES) {
      const r = rule(c, k)
      const has = cell(c, k, ch)
      if (full === has) {
        if (r.on && r.all) { r.all = false; r.channels = (g?.channels || []).map((x) => x.id).filter((x) => x !== ch) }
        else if (r.channels.includes(ch)) r.channels = r.channels.filter((x: string) => x !== ch)
        else { r.channels = [...r.channels, ch]; r.all = false }
        r.on = r.all || r.channels.length > 0
      }
    }
  })
  const chanSel = (v: string, on: (v: string) => void, none = '— не выбран —') => (
    <select className="adm-input" value={v} onChange={(e) => on(e.target.value)}>
      <option value="">{none}</option>
      {g?.channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
    </select>
  )
  const roleSel = (v: string, on: (v: string) => void, none = '— нет —') => (
    <select className="adm-input" value={v} onChange={(e) => on(e.target.value)}>
      <option value="">{none}</option>
      {g?.roles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  )
  const multi = (v: string[], list: Array<{ id: string; name: string }> | undefined, on: (v: string[]) => void, pre = '') => (
    <select className="adm-input" multiple size={4} value={v} onChange={(e) => on(Array.from(e.target.selectedOptions).map((o) => o.value))}>
      {list?.map((c) => <option key={c.id} value={c.id}>{pre}{c.name}</option>)}
    </select>
  )
  const num = (v: number, on: (n: number) => void) => <input className="adm-input" type="number" value={v} onChange={(e) => on(+e.target.value)} />
  const members = d.members.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()) || m.id.includes(q))
  const log = d.log.filter((e) => e.guild === gid && (!logQ || (e.user || '').includes(logQ) || (e.userName || '').toLowerCase().includes(logQ.toLowerCase()) || e.kind === logQ))
  const SUBS: Array<[Sub, string]> = [['channels', 'Каналы'], ['rules', 'Правила'], ['general', 'Общее'], ['auto', 'Автоответы и панели'], ['members', 'Участники'], ['actions', 'Действия'], ['log', 'Журнал']]

  return (
    <div className="adm-body dc">
      <section className="dc-card">
        <h3>Discord-бот <span className={`dc-dot ${online ? 'on' : ''}`} />{online ? (lite ? 'подключён по токену (лёгкий режим)' : 'полный бот на связи') : 'не подключён'}</h3>
        {d.lite?.tokenBad && <p className="dc-warn">Токен <code>DISCORD_BOT_TOKEN</code> на Vercel неверный: Discord его не принял. Скопируй заново в Developer Portal → Bot → Reset Token и сделай Redeploy.</p>}
        {d.lite?.error && !d.lite.tokenBad && <p className="dc-warn">{d.lite.error}</p>}
        {lite && !d.lite?.tokenBad && (
          <div className="dc-note">
            <p style={{ margin: '0 0 6px' }}>Бот <b>{d.lite?.appName}</b> управляется прямо с сайта, отдельный сервер не нужен. Работает: бан, кик, мьют, роли, очистка, закрытие каналов, панели с кнопками, тикеты и встроенный AutoMod Discord (ссылки, инвайты, слова, опасные сайты, спам, массовые @). Правила с пометкой «полный бот» (картинки, файлы, капс, эмодзи, повторы), а также автоответы, приветствия, антирейд и счётчик предупреждений требуют запущенного <code>discord-bot/bot.py</code>.</p>
            <p style={{ margin: 0 }}>Чтобы работали кнопки панелей и тикетов, в Developer Portal → General Information → <b>Interactions Endpoint URL</b> вставь: <code>{typeof location !== 'undefined' ? location.origin : ''}/api/discord/interactions</code> и сохрани.</p>
          </div>
        )}
        {!d.lite && !d.guilds.length && <p className="dc-note">Самый простой способ: добавь на Vercel переменную <code>DISCORD_BOT_TOKEN</code> (токен бота из Developer Portal) и сделай Redeploy, и всё заработает с сайта. Полный бот (<code>discord-bot/bot.py</code>) нужен только для расширенных функций.</p>}
        {!d.secret && !d.lite && <p className="dc-warn">Для полного бота на Vercel не задан <code>DISCORD_BOT_SECRET</code> (минимум 16 символов).</p>}
        {d.secret && !d.lite && !d.guilds.length && <p className="dc-note">Секрет задан. Запусти <code>discord-bot/bot.py</code> и добавь бота на сервер, он появится здесь сам. Инструкция: <code>discord-bot/README.md</code>.</p>}
        <p className="dc-note">Анонсы новых модов через вебхук: {d.webhook ? 'включены' : 'не настроены (DISCORD_WEBHOOK_URL)'}. Команд в очереди: {d.pending}.</p>
        {d.guilds.length > 0 && (
          <label className="dc-row">Сервер
            <select className="adm-input" value={gid} onChange={(e) => { setGid(e.target.value); setCfg(null); load(e.target.value) }}>
              {d.guilds.map((x) => <option key={x.id} value={x.id}>{x.name}{x.members ? ` · ${x.members}` : ''}</option>)}
            </select>
          </label>
        )}
      </section>

      {g && cfg && <>
        <nav className="dc-subs">
          {SUBS.map(([id, t]) => <button key={id} className={sub === id ? 'on' : ''} onClick={() => setSub(id)}>{t}</button>)}
          {dirty && <button className="dc-save" disabled={busy} onClick={save}>Сохранить изменения</button>}
        </nav>

        {sub === 'channels' && (
          <section className="dc-card">
            <h3>Что удалять в каких каналах</h3>
            <p className="dc-note">Отметь галочкой, где правило действует: например, ссылки и картинки запрещены в #чат, а в #медиа можно всё. Заголовок колонки — «все каналы / ничего». Модераторы с правом управлять сообщениями не проверяются.</p>
            <div className="dc-mx-wrap">
              <table className="dc-mx">
                <thead>
                  <tr><th>Канал</th>{RULES.map(([k]) => (
                    <th key={k} title={lite && FULL.includes(k) ? 'Только в полном боте' : ''} style={lite && FULL.includes(k) ? { opacity: 0.4 } : undefined}>{SHORT[k]}{lite && FULL.includes(k) ? '*' : ''}<div><button title="Включить везде" onClick={() => colAll(k, true)}>все</button><button title="Выключить" onClick={() => colAll(k, false)}>нет</button></div></th>
                  ))}</tr>
                </thead>
                <tbody>
                  {g.channels.map((ch) => (
                    <tr key={ch.id}>
                      <td><button className="dc-ch" onClick={() => rowAll(ch.id)} title="Переключить всю строку">#{ch.name}</button></td>
                      {RULES.map(([k]) => <td key={k}><input type="checkbox" checked={cell(cfg, k, ch.id)} onChange={() => toggle(k, ch.id)} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="dc-note">Что именно считать нарушением (разрешённые домены, слова, лимиты) и что делать с нарушителем — на вкладке «Правила».</p>
          </section>
        )}

        {sub === 'rules' && (
          <section className="dc-card">
            <h3>Настройка правил</h3>
            <div className="dc-rules">
              {RULES.map(([k, title, hint]) => {
                const r = rule(cfg, k)
                return (
                  <div key={k} className={`dc-rule${r.on ? ' on' : ''}`}>
                    <label className="dc-chk"><input type="checkbox" checked={r.on} onChange={(e) => colAll(k, e.target.checked)} /> <b>{title}</b></label>
                    <small>{lite && FULL.includes(k) ? 'Только в полном боте! ' : ''}{hint}{r.on ? (r.all ? ' · во всех каналах' : ` · каналов: ${r.channels.length}`) : ''}</small>
                    <label>Что делать
                      <select className="adm-input" value={r.action} onChange={(e) => patch((c) => { rule(c, k).action = e.target.value as 'delete' | 'warn' })}>
                        <option value="delete">Удалить сообщение</option>
                        <option value="warn">Удалить и выдать предупреждение</option>
                      </select>
                    </label>
                    {k === 'links' && <label>Разрешённые домены<input className="adm-input" placeholder="youtube.com, nelacostework.me" value={r.allow.join(', ')} onChange={(e) => patch((c) => { rule(c, 'links').allow = e.target.value.split(/[,\s]+/).filter(Boolean) })} /></label>}
                    {k === 'badlinks' && <label>Опасные домены<textarea className="adm-input" rows={2} placeholder="free-nitro.ru, discord-gift.com" value={r.list.join(', ')} onChange={(e) => patch((c) => { rule(c, 'badlinks').list = e.target.value.split(/[,\s]+/).filter(Boolean) })} /></label>}
                    {k === 'words' && <label>Слова через запятую<textarea className="adm-input" rows={2} value={r.list.join(', ')} onChange={(e) => patch((c) => { rule(c, 'words').list = e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>}
                    {k === 'caps' && <div className="dc-grid"><label>От длины{num(r.minLen, (n) => patch((c) => { rule(c, 'caps').minLen = n }))}</label><label>% заглавных{num(r.percent, (n) => patch((c) => { rule(c, 'caps').percent = n }))}</label></div>}
                    {k === 'spam' && <div className="dc-grid"><label>Сообщений{num(r.count, (n) => patch((c) => { rule(c, 'spam').count = n }))}</label><label>За секунд{num(r.seconds, (n) => patch((c) => { rule(c, 'spam').seconds = n }))}</label></div>}
                    {k === 'emoji' && <label>Максимум эмодзи{num(r.max, (n) => patch((c) => { rule(c, 'emoji').max = n }))}</label>}
                    {k === 'dupes' && <label>Сколько одинаковых подряд{num(r.count, (n) => patch((c) => { rule(c, 'dupes').count = n }))}</label>}
                    {k === 'mentions' && <label>Максимум упоминаний{num(r.max, (n) => patch((c) => { rule(c, 'mentions').max = n }))}</label>}
                    <label>Не трогать роли (Ctrl — несколько)
                      {multi(r.roles, g.roles, (v) => patch((c) => { rule(c, k).roles = v }))}
                    </label>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {sub === 'general' && (
          <section className="dc-card">
            <h3>Общие настройки</h3>
            <div className="dc-grid">
              <label>Канал журнала модерации{chanSel(cfg.logChannel, (v) => patch((c) => { c.logChannel = v }))}</label>
              <label>Предупреждений до тайм-аута{num(cfg.warnLimit, (n) => patch((c) => { c.warnLimit = n }))}</label>
              <label>Длина тайм-аута, минут{num(cfg.timeoutMin, (n) => patch((c) => { c.timeoutMin = n }))}</label>
              <label>Роль новичкам при входе{roleSel(cfg.autoRole, (v) => patch((c) => { c.autoRole = v }))}</label>
              <label>Кикать аккаунты младше (дней, 0 — выкл){num(cfg.minAgeDays, (n) => patch((c) => { c.minAgeDays = n }))}</label>
            </div>
            <label>Роли-исключения: их не проверяет ни одно правило (Ctrl — несколько)
              {multi(cfg.exemptRoles, g.roles, (v) => patch((c) => { c.exemptRoles = v }))}
            </label>
            <label className="dc-chk"><input type="checkbox" checked={cfg.raid.on} onChange={(e) => patch((c) => { c.raid.on = e.target.checked })} /> <b>Антирейд</b>: много новичков за короткое время</label>
            {cfg.raid.on && <div className="dc-grid">
              <label>Входов{num(cfg.raid.joins, (n) => patch((c) => { c.raid.joins = n }))}</label>
              <label>За секунд{num(cfg.raid.seconds, (n) => patch((c) => { c.raid.seconds = n }))}</label>
              <label>Что делать
                <select className="adm-input" value={cfg.raid.action} onChange={(e) => patch((c) => { c.raid.action = e.target.value as 'alert' | 'kick' })}>
                  <option value="alert">Только предупредить в журнале</option>
                  <option value="kick">Кикать новичков</option>
                </select>
              </label>
            </div>}
            <label className="dc-chk"><input type="checkbox" checked={cfg.logs.deletes} onChange={(e) => patch((c) => { c.logs.deletes = e.target.checked })} /> Писать в журнал <b>удалённые</b> сообщения</label>
            <label className="dc-chk"><input type="checkbox" checked={cfg.logs.edits} onChange={(e) => patch((c) => { c.logs.edits = e.target.checked })} /> Писать в журнал <b>изменённые</b> сообщения</label>
            <label className="dc-chk"><input type="checkbox" checked={cfg.ticket.on} onChange={(e) => patch((c) => { c.ticket.on = e.target.checked })} /> <b>Тикеты</b>: кнопка «Создать обращение» открывает приватный канал</label>
            {cfg.ticket.on && <div className="dc-grid">
              <label>Категория для тикетов
                <select className="adm-input" value={cfg.ticket.category} onChange={(e) => patch((c) => { c.ticket.category = e.target.value })}>
                  <option value="">— без категории —</option>
                  {g.categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Роль поддержки (видит все тикеты){roleSel(cfg.ticket.role, (v) => patch((c) => { c.ticket.role = v }))}</label>
            </div>}
            <label className="dc-chk"><input type="checkbox" checked={cfg.welcome.on} onChange={(e) => patch((c) => { c.welcome.on = e.target.checked })} /> <b>Приветствие</b> новых участников</label>
            {cfg.welcome.on && <div className="dc-grid">
              <label>Канал{chanSel(cfg.welcome.channel, (v) => patch((c) => { c.welcome.channel = v }))}</label>
              <label className="wide">Текст ({'{user}'} — упоминание, {'{server}'} — название)<textarea className="adm-input" rows={2} value={cfg.welcome.text} onChange={(e) => patch((c) => { c.welcome.text = e.target.value })} /></label>
            </div>}
          </section>
        )}

        {sub === 'auto' && (
          <>
            <section className="dc-card">
              <h3>Автоответы</h3>
              <p className="dc-note">Если в сообщении встретилось слово или фраза, бот отвечает заданным текстом (не чаще раза в 10 секунд на канал). Не забудь «Сохранить изменения».</p>
              {cfg.replies.map((r, i) => (
                <div key={i} className="dc-grid">
                  <label>Слово / фраза<input className="adm-input" value={r.trigger} onChange={(e) => patch((c) => { c.replies[i].trigger = e.target.value })} /></label>
                  <label className="wide">Ответ<textarea className="adm-input" rows={2} value={r.text} onChange={(e) => patch((c) => { c.replies[i].text = e.target.value })} /></label>
                  <button className="dc-del" onClick={() => patch((c) => { c.replies.splice(i, 1) })}>Удалить</button>
                </div>
              ))}
              <button className="dc-add" onClick={() => patch((c) => { c.replies.push({ trigger: '', text: '' }) })}>+ Добавить автоответ</button>
            </section>
            <section className="dc-card">
              <h3>Панель ролей (кнопки)</h3>
              <p className="dc-note">Бот отправит сообщение с кнопками: нажал — получил роль, нажал ещё раз — убрал. Подойдёт для выбора игры/платформы или для верификации («Я не бот» = одна роль). Роли с правами администратора и управления выдавать кнопками нельзя.</p>
              <div className="dc-grid">
                <label>Канал{chanSel(act.channel, (v) => setAct({ ...act, channel: v }))}</label>
                <label>Заголовок<input className="adm-input" value={act.reason} onChange={(e) => setAct({ ...act, reason: e.target.value })} placeholder="Выбери роль" /></label>
                <label className="wide">Текст<textarea className="adm-input" rows={2} value={act.text} onChange={(e) => setAct({ ...act, text: e.target.value })} /></label>
                <label className="wide">Роли для кнопок (Ctrl — несколько){multi(roles, g.roles, setRoles)}</label>
              </div>
              <button className="btn btn-primary" disabled={busy} onClick={() => send({ kind: 'panel', channel: act.channel, reason: act.reason, text: act.text, roles })}>Отправить панель</button>
            </section>
            <section className="dc-card">
              <h3>Панель тикетов</h3>
              <p className="dc-note">Сообщение с кнопкой «Создать обращение». Нужно включить «Тикеты» во вкладке «Общее» и нажать «Сохранить изменения».</p>
              <div className="dc-grid">
                <label>Канал{chanSel(act.channel, (v) => setAct({ ...act, channel: v }))}</label>
                <label className="wide">Текст<textarea className="adm-input" rows={2} value={act.text} onChange={(e) => setAct({ ...act, text: e.target.value })} placeholder="Нужна помощь? Нажми кнопку, и мы откроем приватный канал." /></label>
              </div>
              <button className="btn btn-primary" disabled={busy} onClick={() => send({ kind: 'ticket_panel', channel: act.channel, text: act.text })}>Отправить панель тикетов</button>
            </section>
          </>
        )}

        {sub === 'members' && (
          <section className="dc-card">
            <h3>Участники</h3>
            <p className="dc-note">Последние 300 зашедших (обновляется раз в 2 минуты). Кнопки отправляют команду боту. Причина берётся из поля ниже.</p>
            <div className="dc-grid">
              <label>Поиск по нику или ID<input className="adm-input" value={q} onChange={(e) => setQ(e.target.value)} /></label>
              <label>Причина<input className="adm-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Нарушение правил" /></label>
            </div>
            <div className="dc-mem">
              {members.slice(0, 80).map((m) => (
                <div key={m.id} className="dc-mrow">
                  <div><b>{m.name}</b>{m.bot && <em> бот</em>}<small>{m.id} · на сервере {age(m.joined)} · аккаунту {age(m.created)}</small></div>
                  <div className="dc-mb">
                    <button onClick={() => send({ kind: 'warn', user: m.id, reason })}>Предупр.</button>
                    <button onClick={() => send({ kind: 'timeout', user: m.id, minutes: cfg.timeoutMin, reason })}>Мьют {cfg.timeoutMin}м</button>
                    <button onClick={() => confirm(`Кикнуть ${m.name}?`) && send({ kind: 'kick', user: m.id, reason })}>Кик</button>
                    <button className="red" onClick={() => confirm(`Забанить ${m.name}?`) && send({ kind: 'ban', user: m.id, reason })}>Бан</button>
                  </div>
                </div>
              ))}
              {!members.length && <p className="dc-note">Никого не найдено. Список появится после первой полной синхронизации бота.</p>}
            </div>
          </section>
        )}

        {sub === 'actions' && (
          <section className="dc-card">
            <h3>Действия</h3>
            <div className="dc-grid">
              <label>Команда
                <select className="adm-input" value={act.kind} onChange={(e) => setAct({ ...act, kind: e.target.value })}>
                  <option value="say">Написать от имени бота</option>
                  <option value="purge">Очистить канал (N сообщений)</option>
                  <option value="slowmode">Медленный режим канала</option>
                  <option value="lock">Закрыть канал (никто не пишет)</option>
                  <option value="unlock">Открыть канал</option>
                  <option value="role_add">Выдать роль</option>
                  <option value="role_remove">Забрать роль</option>
                  <option value="timeout">Тайм-аут</option><option value="untimeout">Снять тайм-аут</option>
                  <option value="kick">Кик</option><option value="ban">Бан</option><option value="unban">Разбан</option>
                  <option value="warn">Предупреждение</option><option value="resetwarn">Сбросить предупреждения</option>
                </select>
              </label>
              {['say', 'purge', 'slowmode', 'lock', 'unlock'].includes(act.kind) && <label>Канал{chanSel(act.channel, (v) => setAct({ ...act, channel: v }))}</label>}
              {!['say', 'purge', 'slowmode', 'lock', 'unlock'].includes(act.kind) && <label>ID пользователя<input className="adm-input" inputMode="numeric" placeholder="или выбери на вкладке «Участники»" value={act.user} onChange={(e) => setAct({ ...act, user: e.target.value.trim() })} /></label>}
              {['role_add', 'role_remove'].includes(act.kind) && <label>Роль{roleSel(act.role, (v) => setAct({ ...act, role: v }), '— выбери —')}</label>}
              {act.kind === 'timeout' && <label>Минут{num(act.minutes, (n) => setAct({ ...act, minutes: n }))}</label>}
              {act.kind === 'purge' && <label>Сообщений (до 100){num(act.count, (n) => setAct({ ...act, count: n }))}</label>}
              {act.kind === 'slowmode' && <label>Секунд между сообщениями (0 — выкл){num(act.count, (n) => setAct({ ...act, count: n }))}</label>}
              {act.kind === 'say' ? <label className="wide">Текст<textarea className="adm-input" rows={3} value={act.text} onChange={(e) => setAct({ ...act, text: e.target.value })} /></label>
                : <label className="wide">Причина<input className="adm-input" value={act.reason} onChange={(e) => setAct({ ...act, reason: e.target.value })} /></label>}
            </div>
            <button className="btn btn-primary" disabled={busy} onClick={() => send(act)}>Отправить боту</button>
          </section>
        )}

        {sub === 'log' && (
          <section className="dc-card">
            <h3>Журнал событий</h3>
            <label>Фильтр: ник, ID или тип (delete, warn, ban, join…)<input className="adm-input" value={logQ} onChange={(e) => setLogQ(e.target.value)} /></label>
            {!log.length && <p className="dc-note">Пока пусто.</p>}
            <ul className="dc-log">
              {log.map((e, i) => <li key={i}><time>{new Date(e.t).toLocaleString('ru-RU')}</time> <b>{e.kind}</b> {e.userName && <span>{e.userName}</span>} {e.text}</li>)}
            </ul>
          </section>
        )}
      </>}
    </div>
  )
}
