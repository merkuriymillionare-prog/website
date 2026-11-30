// Цены считает сервер, а не браузер. Держи в синхроне с CONFIG в public/builder/index.html
// (basePrice, extraPrice и названия допов). Проверка: `node scripts/check-pricing.mjs`.
export const BASE_PRICE = 350
export const EXTRA_PRICE = 150
export const EXTRA_TITLES = [
  'Заменка оружия в руке',
  'Перекраска интерфейсов',
  'Кастомный логотип сервера',
  'Кастомный интерфейс киосков',
  'Замена спидометра',
  'Старое табло каптов',
]

/** Сумма по тексту заявки: берём последнюю строку «Допы:» (её всегда добавляет конструктор в конце). */
export function priceFromText(text: string): { total: number; extras: number } {
  const lines = text.split('\n').filter((l) => /^Допы:/.test(l))
  const line = (lines[lines.length - 1] ?? '').slice(5)
  const extras = EXTRA_TITLES.filter((t) => line.includes(t)).length
  return { total: BASE_PRICE + extras * EXTRA_PRICE, extras }
}

/** Подменяем строку «Итого: …» в тексте на посчитанную сервером. */
export function fixTotalLine(text: string, total: number): string {
  const i = text.lastIndexOf('\nИтого:')
  if (i < 0) return `${text}\n\nИтого: ${total} ₽`
  return `${text.slice(0, i)}\nИтого: ${total} ₽`
}
