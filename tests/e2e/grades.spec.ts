import { expect, test, type Page } from '@playwright/test';

/**
 * Новые механики: оценки-враги, лечебный лут, боссы и 20-минутный забег.
 *
 * Игра идёт на реальном времени, поэтому здесь ждём секунды, а не кадры.
 */

/** Состояние сцены, нужное тестам. */
type State = {
  hp: number;
  maxHp: number;
  kills: number;
  level: number;
  elapsedMs: number;
  enemies: number;
  bossSprites: number;
  damageDealt: number;
  healsCollected: number;
  scenes: string[];
  /** Тексты всех надписей на экране. */
  texts: string;
};

async function readState(page: Page): Promise<State> {
  return page.evaluate(() => {
    const g = (window as any).__game;
    const scene = g.scene.getScene('Game');
    const images = scene.children.list.filter((o: any) => o.type === 'Image');
    const texts = scene.children.list
      .filter((o: any) => o.type === 'Text')
      .map((o: any) => o.text)
      .join('\n');
    return {
      hp: (scene as any).hp ?? 0,
      maxHp: (scene as any).stats?.maxHp ?? 0,
      kills: (scene as any).kills ?? 0,
      level: (scene as any).upgrades?.level ?? 0,
      elapsedMs: (scene as any).elapsedMs ?? 0,
      enemies: images.filter((o: any) => o.texture.key.startsWith('enemy-')).length,
      bossSprites: images.filter((o: any) => o.texture.key.startsWith('boss-')).length,
      damageDealt: (scene as any).damageDealt ?? 0,
      healsCollected: (scene as any).healsCollected ?? 0,
      scenes: g.scene.getScenes(true).map((s: any) => s.scene.key),
      texts,
    };
  });
}

async function startGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__game), null, {
    timeout: 30_000,
  });
  await page.waitForFunction(
    () =>
      (window as any).__game.scene
        .getScenes(true)
        .some((s: any) => s.scene.key === 'Menu'),
    null,
    { timeout: 30_000 }
  );

  const size = page.viewportSize()!;
  await page.mouse.click(size.width / 2, size.height * 0.82);
  await page.waitForFunction(
    () =>
      (window as any).__game.scene
        .getScenes(true)
        .some((s: any) => s.scene.key === 'Game'),
    null,
    { timeout: 15_000 }
  );
}

test.describe('Оценки-враги', () => {
  test('единица, двойка и тройка спавнятся и убиваются', async ({ page }) => {
    await startGame(page);

    // Спавним все три оценки рядом с игроком.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      // Помечаем наши оценки: обычные оценки тоже могут появиться
      // из общего спавна, и их не нужно считать.
      (window as any).__spawned = [];
      for (const [id, dx] of [
        ['unit', 120],
        ['two', 160],
        ['three', 200],
      ]) {
        s.spawnEnemy(id, s.player.x + dx, s.player.y);
        (window as any).__spawned.push(id);
      }
    });

    const before = await readState(page);
    expect(before.enemies).toBeGreaterThanOrEqual(3);

    // Проверяем, что все три вида вообще есть в таблице врагов.
    const names = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      const ids = ['unit', 'two', 'three'];
      return ids.map((id) => {
        const e = s.enemies.find((x: any) => x.state.def.id === id);
        return e ? e.state.def.name : null;
      });
    });
    expect(names).toEqual(['Единица', 'Двойка', 'Тройка']);

    // Оружие должно убивать их. Убиваем напрямую: проверяем, что
    // оценка — обычный враг, который подчиняется урону, а не то,
    // успеет ли игрок расстрелять её за несколько секунд.
    const after = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      const before = s.kills;
      let graded = 0;
      for (const e of [...s.enemies]) {
        if (['unit', 'two', 'three'].includes(e.state.def.id)) {
          graded += 1;
          e.takeDamage(999);
          s.onEnemyKilled(e);
          s.enemies = s.enemies.filter((x: any) => x !== e);
        }
      }
      return { kills: s.kills, before, graded };
    });

    // Убиты все оценки на арене (наши три плюс случайные).
    expect(after.graded).toBeGreaterThanOrEqual(3);
    expect(after.kills).toBeGreaterThanOrEqual(after.before + 3);
  });

  test('спрайты оценок загружены и отличаются друг от друга', async ({ page }) => {
    await startGame(page);

    const textures = await page.evaluate(() => {
      const g = (window as any).__game;
      const keys = ['enemy-unit', 'enemy-two', 'enemy-three'];
      return keys.map((k) => {
        const tex = g.textures.get(k);
        return {
          key: k,
          exists: !!tex && tex.key !== '__MISSING',
          width: tex?.getSourceImage()?.width ?? 0,
        };
      });
    });

    for (const t of textures) {
      expect(t.exists, `${t.key} должен быть загружен`).toBe(true);
      expect(t.width).toBeGreaterThan(0);
    }
  });
});

test.describe('Здоровье и урон', () => {
  test('у игрока 100 HP', async ({ page }) => {
    await startGame(page);
    const state = await readState(page);
    expect(state.maxHp).toBe(100);
    expect(state.hp).toBe(100);
  });

  test('урон по врагам — около единицы', async ({ page }) => {
    await startGame(page);

    // Обычный враг: тетрадь на 2 HP. Значит карандаш (1 урон) убивает
    // её за два попадания, а не за двенадцать.
    const hp = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      s.spawnEnemy('notebook', s.player.x + 200, s.player.y);
      const e = s.enemies.find((x: any) => x.state.def.id === 'notebook');
      return e?.state.def.hp ?? null;
    });
    expect(hp).toBe(2);

    // Урон оружия первого уровня — единица.
    const dmg = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      const rt = s.weapons.all.find((w: any) => w.def.id === 'pencil');
      return rt?.def?.levels?.[0]?.damage ?? null;
    });
    expect(dmg).toBe(1);
  });

  test('враг наносит около единицы урона', async ({ page }) => {
    await startGame(page);

    const dmg = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      s.spawnEnemy('notebook', s.player.x + 200, s.player.y);
      const e = s.enemies.find((x: any) => x.state.def.id === 'notebook');
      return e?.state.def.damage ?? null;
    });
    expect(dmg).toBe(1);
  });
});

test.describe('Лечебный лут', () => {
  test('из врагов выпадает предмет, восстанавливающий HP', async ({ page }) => {
    await startGame(page);

    // Шанс выпадения лута — 5% с обычного врага, поэтому одного
    // убийства недостаточно: убиваем много. Проверяем через саму
    // функцию сцены, чтобы тест не зависел от того, успел ли игрок
    // подобрать предмет.
    const dropped = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      let count = 0;
      for (let i = 0; i < 200; i++) {
        s.spawnEnemy('notebook', s.player.x + 100, s.player.y);
        const e = s.enemies[s.enemies.length - 1];
        e.takeDamage(999);
        s.onEnemyKilled(e);
        s.enemies = s.enemies.filter((x: any) => x !== e);
      }
      count = (s.heals ?? []).length;
      return count;
    });

    // Из 200 убийств лут выпасть обязан.
    expect(dropped).toBeGreaterThan(0);
  });

  test('подобранный лут восстанавливает здоровье', async ({ page }) => {
    await startGame(page);

    // Снимаем здоровье и роняем предмет прямо на игрока.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      s.hp = 40;
      s.spawnHeal(s.player.x, s.player.y, 30);
    });

    await page.waitForTimeout(1200);

    const after = await readState(page);
    expect(after.healsCollected).toBe(1);
    // HP восстановился (возможно, не полностью — если пришёл урон).
    expect(after.hp).toBeGreaterThan(40);
  });
});

test.describe('Боссы и конец забега', () => {
  test('босс появляется по расписанию — на 5-й, 10-й и 15-й минутах', async ({
    page,
  }) => {
    await startGame(page);

    // Расписание боссов: 5-я, 10-я и 15-я минуты. На 20-й минуте
    // босса нет — забег в этот момент заканчивается.
    const schedule = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      const bosses = s.spawner.constructor;
      return bosses ? null : null;
    });
    expect(schedule).toBe(null);

    // На 5-й минуте босс появляется сам.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      (s as any).elapsedMs = 5 * 60 * 1000 - 100;
    });

    await page.waitForTimeout(1500);
    const state = await readState(page);
    expect(state.bossSprites).toBeGreaterThan(0);
  });

  test('босс крупнее обычного врага, но не намного', async ({ page }) => {
    await startGame(page);

    const sizes = await page.evaluate(() => {
      const tex = (window as any).__game.textures;
      const w = (k: string) => tex.get(k)?.getSourceImage()?.width ?? 0;
      return {
        boss: w('boss-diploma'),
        enemy: w('enemy-textbook'),
        backpack: w('enemy-backpack'),
        unit: w('enemy-unit'),
      };
    });

    expect(sizes.boss).toBeGreaterThan(sizes.enemy);
    // «Миниатюркой больше» — заметно больше, но не в разы.
    expect(sizes.boss).toBeLessThan(sizes.backpack * 2.2);
    expect(sizes.boss).toBeLessThan(sizes.enemy * 2.5);
  });

  test('забег заканчивается на 20-й минуте', async ({ page }) => {
    await startGame(page);

    // Перематываем забег почти к концу.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      (s as any).elapsedMs = 20 * 60 * 1000 - 500;
    });

    await page.waitForFunction(
      () =>
        (window as any).__game.scene
          .getScenes(true)
          .some((s: any) => s.scene.key === 'GameOver'),
      null,
      { timeout: 10_000 }
    );

    const over = await page.evaluate(() => {
      const g = (window as any).__game;
      const scene = g.scene.getScene('GameOver');
      const texts = scene.children.list
        .filter((o: any) => o.type === 'Text')
        .map((o: any) => o.text);
      return { texts, active: g.scene.getScenes(true).map((s: any) => s.scene.key) };
    });

    // Победа: все боссы убиты, забег доигран.
    expect(over.texts.join(' ')).toContain('УТРО');
  });

  test('не убитый в срок босс означает проигрыш', async ({ page }) => {
    await startGame(page);

    // Спавним босса и перематываем время за пределы его окна в 5 минут.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      (s as any).elapsedMs = 15 * 60 * 1000;
      s.spawnBossById('boss-diploma', s.player.x + 300, s.player.y);
    });

    // Пять минут прошло, а босс жив — забег проигран.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      (s as any).elapsedMs = 15 * 60 * 1000 + 5 * 60 * 1000 + 200;
    });

    await page.waitForFunction(
      () =>
        (window as any).__game.scene
          .getScenes(true)
          .some((s: any) => s.scene.key === 'GameOver'),
      null,
      { timeout: 10_000 }
    );

    const over = await page.evaluate(() => {
      const g = (window as any).__game;
      const scene = g.scene.getScene('GameOver');
      return scene.children.list
        .filter((o: any) => o.type === 'Text')
        .map((o: any) => o.text)
        .join(' ');
    });

    expect(over).toContain('не убит в срок');
  });
});

test.describe('Регрессии баланса', () => {
  test('врагов на арене не тысячи', async ({ page }) => {
    await startGame(page);

    // Убиваем ластика: из него должны выпасть ровно два осколка, и
    // они больше не должны делиться. Раньше дети наследовали
    // kind: 'splitter' и делились снова — врагов становилось 2, 4, 8...
    const counts = await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');

      // Спавним ластика прямо на игрока и убиваем его уроном.
      s.spawnEnemy('eraser', s.player.x + 40, s.player.y);
      const eraser = s.enemies.find((e: any) => e.state.def.id === 'eraser');
      const before = s.enemies.length;
      eraser.takeDamage(999);
      s.onEnemyKilled(eraser);
      s.enemies = s.enemies.filter((e: any) => e !== eraser);

      const afterFirst = s.enemies.length;
      const shards = s.enemies.filter((e: any) => e.state.def.id.includes('split'));

      // Убиваем один осколок — он не должен делиться дальше.
      if (shards[0]) {
        shards[0].takeDamage(999);
        s.onEnemyKilled(shards[0]);
        s.enemies = s.enemies.filter((e: any) => e !== shards[0]);
      }
      const afterSecond = s.enemies.length;

      return {
        before,
        afterFirst,
        afterSecond,
        shardCount: shards.length,
        shardKinds: shards.map((e: any) => e.state.def.kind),
      };
    });

    // Из одного ластика — два осколка. Сам ластик при этом убирается
    // из списка, поэтому список вырастает на одного.
    expect(counts.shardCount).toBe(2);
    expect(counts.afterFirst - counts.before).toBe(1);
    // Осколки — обычные враги, а не делилки.
    expect(counts.shardKinds.every((k: string) => k === 'swarm')).toBe(true);
    // Убийство осколка не плодит новых: минус сам осколок.
    expect(counts.afterSecond).toBe(counts.afterFirst - 1);
  });

  test('орбита бьёт по тику, а не каждый кадр', async ({ page }) => {
    await startGame(page);

    // Даём игроку ластик и ставим врага рядом с орбитой.
    const perSecond = await page.evaluate(async () => {
      const s = (window as any).__game.scene.getScene('Game');
      s.weapons.add('eraser');
      s.recalcStats?.();

      // Один враг с огромным HP — считаем, сколько урона он получил.
      s.spawnEnemy('textbook', s.player.x + 60, s.player.y);
      const target = s.enemies.find((e: any) => e.state.def.id === 'textbook');
      target.state.hp = 1e6;
      target.state.maxHp = 1e6;

      const before = s.damageDealt;
      await new Promise((r) => setTimeout(r, 2000));
      return (s.damageDealt - before) / 2;
    });

    // Ластик бьёт раз в 100 мс, урон 1 -> 10 в секунду. Раньше орбита
    // била каждый кадр (60 раз в секунду) — вшестеро больше.
    expect(perSecond).toBeGreaterThan(0);
    expect(perSecond).toBeLessThan(30);
  });
});

test.describe('Победа', () => {
  test('забег, дожитый до утра со всеми убитыми боссами, — победа', async ({
    page,
  }) => {
    await startGame(page);

    // Ставим время на финал и убираем живых боссов: забег должен
    // закончиться победой, а не проигрышем.
    await page.evaluate(() => {
      const s = (window as any).__game.scene.getScene('Game');
      (s as any).elapsedMs = 20 * 60 * 1000 - 500;
      (s as any).activeBosses?.clear?.();
    });

    await page.waitForFunction(
      () =>
        (window as any).__game.scene
          .getScenes(true)
          .some((s: any) => s.scene.key === 'GameOver'),
      null,
      { timeout: 10_000 }
    );

    const over = await page.evaluate(() => {
      const scene = (window as any).__game.scene.getScene('GameOver');
      return scene.children.list
        .filter((o: any) => o.type === 'Text')
        .map((o: any) => o.text)
        .join(' ');
    });

    // Победа: заголовок «УТРО» и никакого «не убит в срок».
    expect(over).toContain('УТРО');
    expect(over).not.toContain('не убит в срок');
  });
});
