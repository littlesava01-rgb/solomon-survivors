import { describe, expect, it } from 'vitest';
import { BOSSES, ENEMIES, availableEnemies, dueBoss } from '../src/data/enemies';
import { WEAPONS } from '../src/data/weapons';
import { PASSIVES } from '../src/data/weapons';
import { UpgradeSystem } from '../src/systems/UpgradeSystem';
import { WeaponManager } from '../src/managers/WeaponManager';

/**
 * Тесты таблиц врагов, оружия и выбора апгрейдов.
 *
 * Здесь ловятся ошибки, которые не видно на глаз: неправильный урон,
 * босс, который не появится вовремя, и карточка, на которой вместо
 * апгрейда окажется undefined.
 */
describe('таблица врагов', () => {
  it('все id врагов уникальны', () => {
    const ids = ENEMIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('оценки на месте и следуют по силе', () => {
    const unit = ENEMIES.find((e) => e.id === 'unit');
    const two = ENEMIES.find((e) => e.id === 'two');
    const three = ENEMIES.find((e) => e.id === 'three');

    expect(unit?.name).toBe('Единица');
    expect(two?.name).toBe('Двойка');
    expect(three?.name).toBe('Тройка');

    // Каждая следующая оценка живучее и быстрее предыдущей.
    expect(two!.hp).toBeGreaterThan(unit!.hp);
    expect(three!.hp).toBeGreaterThan(two!.hp);
    expect(three!.speed).toBeGreaterThan(unit!.speed);
  });

  it('HP и урон врагов положительные', () => {
    for (const e of [...ENEMIES, ...BOSSES]) {
      expect(e.hp, `${e.id}: hp`).toBeGreaterThan(0);
      expect(e.damage, `${e.id}: damage`).toBeGreaterThan(0);
      expect(e.speed, `${e.id}: speed`).toBeGreaterThan(0);
      expect(e.radius, `${e.id}: radius`).toBeGreaterThan(0);
    }
  });

  it('боссы появляются на 5-й, 10-й и 15-й минутах', () => {
    const times = BOSSES.map((b) => b.spawnTimeMs).sort((a, b) => a - b);
    expect(times).toEqual([
      5 * 60 * 1000,
      10 * 60 * 1000,
      15 * 60 * 1000,
    ]);
    // На 20-й минуте босса нет — забег в этот момент заканчивается.
    expect(BOSSES.some((b) => b.spawnTimeMs >= 20 * 60 * 1000)).toBe(false);
  });

  it('босс выпускается по расписанию и не выпускается дважды', () => {
    const spawned = new Set<string>();
    expect(dueBoss(4 * 60 * 1000, spawned)).toBeNull();

    const first = dueBoss(5 * 60 * 1000, spawned);
    expect(first?.id).toBe('boss-exam');
    spawned.add(first!.id);
    expect(dueBoss(5 * 60 * 1000, spawned)).toBeNull();

    const second = dueBoss(10 * 60 * 1000, spawned);
    expect(second?.id).toBe('boss-diary');
    spawned.add(second!.id);

    const third = dueBoss(15 * 60 * 1000, spawned);
    expect(third?.id).toBe('boss-diploma');
  });

  it('враги появляются по мере хода забега', () => {
    const early = availableEnemies(0).map((e) => e.id);
    expect(early).toContain('notebook');
    expect(early).toContain('unit');
    // Тройка появляется с четвёртой минуты.
    expect(early).not.toContain('three');
    expect(availableEnemies(4 * 60 * 1000).map((e) => e.id)).toContain('three');
  });

  it('спрайты оценок есть в реестре', () => {
    const sprites = ['enemy-unit', 'enemy-two', 'enemy-three'];
    for (const id of sprites) {
      const def = ENEMIES.find((e) => e.sprite === id);
      expect(def, `${id} должен быть в таблице врагов`).toBeTruthy();
    }
  });
});

describe('таблица оружия', () => {
  it('базовый урон оружия — около единицы', () => {
    for (const w of WEAPONS) {
      expect(w.levels[0].damage, `${w.id}: базовый урон`).toBeGreaterThanOrEqual(1);
      expect(w.levels[0].damage, `${w.id}: базовый урон`).toBeLessThanOrEqual(3);
    }
  });

  it('урон растёт с уровнем', () => {
    for (const w of WEAPONS) {
      const damages = w.levels.map((l) => l.damage);
      // Последний уровень не может быть слабее первого.
      expect(damages[damages.length - 1], `${w.id}`).toBeGreaterThanOrEqual(
        damages[0]
      );
    }
  });

  it('у каждого оружия есть спрайт и уровни', () => {
    for (const w of WEAPONS) {
      expect(w.sprite, `${w.id}: sprite`).toBeTruthy();
      expect(w.levels.length, `${w.id}: уровни`).toBeGreaterThan(0);
    }
  });

  it('у каждой пассивки есть уровни', () => {
    for (const p of PASSIVES) {
      expect(p.levels, `${p.id}`).toBeGreaterThan(0);
    }
  });
});

describe('выбор апгрейда', () => {
  it('всегда выдаёт ровно три карточки', () => {
    const upgrades = new UpgradeSystem(new WeaponManager());
    const options = upgrades.rollOptions(3);
    expect(options.length).toBe(3);
    for (const o of options) {
      expect(o, 'карточка не должна быть undefined').toBeTruthy();
      expect(o.kind).toBeTruthy();
    }
  });

  it('не ломается, когда доступен только один апгрейд', () => {
    // Регрессия: при единственном доступном апгрейде брался options[1] —
    // то есть undefined, и игра падала на «reading 'kind'».
    const upgrades = new UpgradeSystem(new WeaponManager());
    for (const w of WEAPONS) {
      upgrades.apply({
        kind: 'weapon',
        id: `weapon-${w.id}`,
        title: w.name,
        description: '',
        icon: w.sprite,
        weaponId: w.id,
      });
    }
    // Все оружия взяты — нового предложить нечем.
    for (let i = 0; i < PASSIVES.length; i++) {
      const p = PASSIVES[i];
      upgrades.apply({
        kind: 'passive',
        id: `passive-${p.id}`,
        title: p.name,
        description: '',
        icon: p.icon,
        passiveId: p.id,
      });
    }

    const options = upgrades.rollOptions(3);
    expect(options.length).toBe(3);
    for (const o of options) {
      expect(o).toBeTruthy();
      expect(o.kind).toBeTruthy();
    }
  });
});
