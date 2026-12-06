// Каталог модов: категории (общие для сайта и админки)
export type ModCat = { id: string; title: string; group: string }
export const MOD_GROUPS = ['Оружие', 'Звуки', 'Графика и погода', 'Худы и интерфейс', 'Скрипты', 'Транспорт и скины', 'Прочее'] as const
export const MOD_CATS: ModCat[] = [
  { id: 'deagle', title: 'Deagle', group: 'Оружие' },
  { id: 'm4', title: 'M4', group: 'Оружие' },
  { id: 'akm', title: 'AKM-47', group: 'Оружие' },
  { id: 'shotgun', title: 'Shotgun', group: 'Оружие' },
  { id: 'gunpack', title: 'Gun pack (целый пак)', group: 'Оружие' },
  { id: 'snd_deagle', title: 'Звуки выстрелов Deagle', group: 'Звуки' },
  { id: 'snd_m4', title: 'Звуки выстрелов M4', group: 'Звуки' },
  { id: 'snd_akm', title: 'Звуки выстрелов AKM-47', group: 'Звуки' },
  { id: 'snd_shotgun', title: 'Звуки выстрелов Shotgun', group: 'Звуки' },
  { id: 'sounds', title: 'Другие звуки', group: 'Звуки' },
  { id: 'weather', title: 'Погоды', group: 'Графика и погода' },
  { id: 'graphics', title: 'Графика', group: 'Графика и погода' },
  { id: 'effects', title: 'Эффекты', group: 'Графика и погода' },
  { id: 'huds', title: 'Худы', group: 'Худы и интерфейс' },
  { id: 'fonts', title: 'Шрифты', group: 'Худы и интерфейс' },
  { id: 'scripts', title: 'CLEO / LUA / ASI', group: 'Скрипты' },
  { id: 'anims', title: 'Анимации', group: 'Скрипты' },
  { id: 'cars', title: 'Транспорт', group: 'Транспорт и скины' },
  { id: 'skins', title: 'Скины', group: 'Транспорт и скины' },
  { id: 'other', title: 'Прочее', group: 'Прочее' },
]
// старые категории (до v55) остаются читаемыми у уже добавленных модов
const LEGACY: Record<string, string> = { guns: 'Оружие', gunpacks: 'Паки оружия', gunicons: 'Иконки оружия', gunsounds: 'Звуки оружий' }
export const catTitle = (id: string) => MOD_CATS.find((c) => c.id === id)?.title ?? LEGACY[id] ?? 'Прочее'
export type PublicMod = { id: string; title: string; cat: string; author: string; desc: string; images: string[]; downloads: number; views: number; createdAt: number; hasLink: boolean; favs?: number; comments?: number }
