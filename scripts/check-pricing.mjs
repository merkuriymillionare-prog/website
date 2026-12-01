// Сверяет цены/допы сервера (lib/server/pricing.ts) с конструктором. Запуск: node scripts/check-pricing.mjs
import fs from 'node:fs'
const html = fs.readFileSync('public/builder/index.html', 'utf8')
const ts = fs.readFileSync('lib/server/pricing.ts', 'utf8')
const num = (s, re) => Number(s.match(re)?.[1])
const titles = (s) => [...s.matchAll(/title:'([^']+)'/g)].map((m) => m[1]).filter((t) => !/^Дигл|^Шотган|^M4/.test(t))
const hb = num(html, /basePrice:\s*(\d+)/), he = num(html, /extraPrice:\s*(\d+)/)
const sb = num(ts, /BASE_PRICE\s*=\s*(\d+)/), se = num(ts, /EXTRA_PRICE\s*=\s*(\d+)/)
const ht = titles(html.slice(html.indexOf('extras: ['))), st = [...ts.matchAll(/'([^']+)',/g)].map((m) => m[1])
const hh = num(html, /hudPrice:\s*(\d+)/), sh = num(ts, /HUD_PRICE\s*=\s*(\d+)/)
const ok = hh === sh && hb === sb && he === se && JSON.stringify(ht) === JSON.stringify(st)
console.log(ok ? 'OK: цены и допы совпадают' : `РАЗНИЦА: builder ${hb}/${he} ${ht} vs server ${sb}/${se} ${st}`)
process.exit(ok ? 0 : 1)
