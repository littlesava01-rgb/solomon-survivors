/**
 * Таблица врагов.
 *
 * Числа — баланс. Их можно крутить, не трогая геймплейный код.
 * Поле `sprite` — ключ в реестре спрайтов (src/assets/sprites.ts).
 */

export type EnemyKind = 'swarm' | 'charger' | 'bouncer' | 'tank' | 'shooter' | 'splitter' | 'dropper';

export interface EnemyDef {
  id: string;
  name: string;
  sprite: string;
  kind: EnemyKind;
  hp: number;
  speed: number;
  damage: number;
  xp: number;
  /** Вес в случайном спавне — чем больше, тем чаще появляется. */
  weight: number;
  /** Минуты с начала забега, с которых враг появляется. */
  minTime: number;
  /** Радиус коллизии (px). */
  radius: number;
  /** Масштаб спрайта. */
  scale: number;
  /**
   * Босс или обычный враг.
   *
   * Босс живёт дольше и обязан быть убит в отведённое окно: если
   * не убит, забег проигран.
   */
  isBoss?: boolean;
}

export const ENEMIES: EnemyDef[] = [
  {
    id: 'notebook',
    name: 'Тетрадь',
    sprite: 'enemy-notebook',
    kind: 'swarm',
    hp: 2,
    speed: 78,
    damage: 1,
    xp: 1,
    weight: 100,
    minTime: 0,
    radius: 18,
    scale: 1,
  },
  {
    id: 'chalk',
    name: 'Мел',
    sprite: 'enemy-chalk',
    kind: 'swarm',
    hp: 1,
    speed: 118,
    damage: 1,
    xp: 1,
    weight: 80,
    minTime: 0,
    radius: 12,
    scale: 1,
  },
  {
    id: 'pointer',
    name: 'Указка',
    sprite: 'enemy-pointer',
    kind: 'charger',
    hp: 3,
    speed: 145,
    damage: 2,
    xp: 2,
    weight: 60,
    minTime: 0,
    radius: 16,
    scale: 1,
  },
  {
    id: 'pencil',
    name: 'Карандаш',
    sprite: 'enemy-pencil',
    kind: 'bouncer',
    hp: 3,
    speed: 122,
    damage: 2,
    xp: 2,
    weight: 70,
    minTime: 120000,
    radius: 15,
    scale: 1,
  },
  {
    id: 'ruler',
    name: 'Линейка',
    sprite: 'enemy-ruler',
    kind: 'shooter',
    hp: 4,
    speed: 96,
    damage: 2,
    xp: 3,
    weight: 45,
    minTime: 240000,
    radius: 18,
    scale: 1,
  },
  {
    id: 'eraser',
    name: 'Ластик',
    sprite: 'enemy-eraser',
    kind: 'splitter',
    hp: 5,
    speed: 108,
    damage: 2,
    xp: 3,
    weight: 40,
    minTime: 300000,
    radius: 18,
    scale: 1,
  },
  {
    id: 'textbook',
    name: 'Учебник',
    sprite: 'enemy-textbook',
    kind: 'tank',
    hp: 8,
    speed: 58,
    damage: 4,
    xp: 5,
    weight: 30,
    minTime: 360000,
    radius: 24,
    scale: 1,
  },
  {
    id: 'diary',
    name: 'Дневник',
    sprite: 'enemy-diary',
    kind: 'shooter',
    hp: 6,
    speed: 112,
    damage: 3,
    xp: 5,
    weight: 30,
    minTime: 480000,
    radius: 18,
    scale: 1,
  },
  {
    id: 'ink',
    name: 'Краска',
    sprite: 'enemy-ink',
    kind: 'swarm',
    hp: 6,
    speed: 104,
    damage: 3,
    xp: 4,
    weight: 25,
    minTime: 540000,
    radius: 17,
    scale: 1,
  },
  {
    id: 'backpack',
    name: 'Рюкзак',
    sprite: 'enemy-backpack',
    kind: 'dropper',
    hp: 12,
    speed: 68,
    damage: 5,
    xp: 8,
    weight: 20,
    minTime: 600000,
    radius: 26,
    scale: 1,
  },

  // ── Оценки ────────────────────────────────────────────────────────────────
  // «Единица», «Двойка», «Тройка»: крупные цифры, написанные толстым
  // шрифтом. Единица чёрная, двойка красная, тройка синяя.
  //
  // Быстрые и хрупкие: много штук, слабые по одному удару. Зато их
  // много — толпа из оценок выедает здоровье быстрее любой другой
  // группы.
  {
    id: 'unit',
    name: 'Единица',
    sprite: 'enemy-unit',
    kind: 'swarm',
    hp: 2,
    speed: 138,
    damage: 1,
    xp: 1,
    weight: 90,
    minTime: 0,
    radius: 18,
    scale: 1,
  },
  {
    id: 'two',
    name: 'Двойка',
    sprite: 'enemy-two',
    kind: 'swarm',
    hp: 4,
    speed: 148,
    damage: 1,
    xp: 2,
    weight: 70,
    minTime: 120000,
    radius: 19,
    scale: 1,
  },
  {
    id: 'three',
    name: 'Тройка',
    sprite: 'enemy-three',
    kind: 'swarm',
    hp: 7,
    speed: 158,
    damage: 2,
    xp: 3,
    weight: 55,
    minTime: 240000,
    radius: 20,
    scale: 1,
  },
];

/**
 * Боссы. Появляются в заданные моменты забега.
 * spawnTimeMs — от начала забега.
 */
export interface BossDef extends EnemyDef {
  spawnTimeMs: number;
  /** Большой ли спрайт — увеличенный масштаб и радиус. */
  isBoss?: boolean;
}

export const BOSSES: BossDef[] = [
  {
    id: 'boss-exam',
    name: 'Контрольная',
    sprite: 'boss-exam',
    kind: 'shooter',
    hp: 1600,
    speed: 92,
    damage: 8,
    xp: 40,
    weight: 0,
    minTime: 0,
    radius: 42,
    scale: 1,
    spawnTimeMs: 5 * 60 * 1000,
    isBoss: true,
  },
  {
    id: 'boss-diary',
    name: 'Дневник с двойками',
    sprite: 'boss-diary',
    kind: 'splitter',
    hp: 1600,
    speed: 100,
    damage: 10,
    xp: 60,
    weight: 0,
    minTime: 0,
    radius: 46,
    scale: 1,
    spawnTimeMs: 10 * 60 * 1000,
    isBoss: true,
  },
  {
    id: 'boss-diploma',
    name: 'Диплом',
    sprite: 'boss-diploma',
    kind: 'tank',
    hp: 1600,
    speed: 82,
    damage: 12,
    xp: 100,
    weight: 0,
    minTime: 0,
    radius: 50,
    scale: 1,
    spawnTimeMs: 15 * 60 * 1000,
    isBoss: true,
  },
];

/** Враги, доступные в момент времени elapsedMs. */
export function availableEnemies(elapsedMs: number): EnemyDef[] {
  return ENEMIES.filter((e) => elapsedMs >= e.minTime);
}

/** Босс, которого пора выпустить (или null). */
export function dueBoss(elapsedMs: number, spawned: Set<string>): BossDef | null {
  for (const boss of BOSSES) {
    if (elapsedMs >= boss.spawnTimeMs && !spawned.has(boss.id)) return boss;
  }
  return null;
}
