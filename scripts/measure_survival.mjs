/**
 * Замер выживаемости: сколько HP Соломон теряет за забег.
 *
 * Отдельно от measure_dps.mjs, где здоровье поддерживается ради
 * замера DPS. Здесь — настоящая игра: игрок не бессмертен, а
 * автопилот уклоняется от толпы как живой человек.
 *
 * Показывает, держит ли игрок 20 минут с 100 HP и хватает ли лечебного
 * лута.
 *
 * Запуск: node scripts/measure_survival.mjs
 */
import { chromium } from 'playwright';

const URL = process.env.PROBE_URL ?? 'http://127.0.0.1:4177/';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

await page.goto(URL, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  window.__game.scene.start('Game');
});
await page.waitForFunction(() => {
  const g = window.__game;
  return g?.scene?.getScene('Game')?.scene?.isActive?.() === true;
});

// Автопилот: уклоняется от толпы, старается держаться от врагов
// подальше и собирает лечебный лут.
await page.evaluate(() => {
  const g = window.__game;
  window.__probe = { samples: [], heals: 0 };
  window.__probeDrive = setInterval(() => {
    const s = g.scene.getScene('Game');
    if (!s || !s.player) return;

    const lvl = g.scene.getScene('LevelUp');
    if (lvl && lvl.scene.isActive() && lvl.data_?.options?.length) {
      const opt = lvl.data_.options[0];
      lvl.data_.onChoose(opt);
      lvl.scene.resume('Game');
      lvl.scene.stop();
      return;
    }

    // Вектор от ближайших врагов.
    let fx = 0;
    let fy = 0;
    let nearest = Infinity;
    for (const e of s.enemies) {
      const dx = s.player.x - e.x;
      const dy = s.player.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d < 1) continue;
      if (d < nearest) nearest = d;
      const w = d < 320 ? 1 / d : 0;
      fx += (dx / d) * w;
      fy += (dy / d) * w;
    }

    if (nearest === Infinity) {
      const t = performance.now() / 1000;
      fx = Math.cos(t * 0.5);
      fy = Math.sin(t * 0.5);
    }

    // К еде тянемся, если она рядом: лут лечит, а найти его в толпе
    // без этого невозможно.
    for (const h of s.heals ?? []) {
      const dx = h.x - s.player.x;
      const dy = h.y - s.player.y;
      const d = Math.hypot(dx, dy);
      if (d < 400 && d > 1) {
        fx += (dx / d) * 0.9;
        fy += (dy / d) * 0.9;
      }
    }

    const len = Math.hypot(fx, fy);
    if (len > 0) {
      fx /= len;
      fy /= len;
    }
    const M = 3900;
    if (s.player.x < 300) fx += 0.8;
    if (s.player.x > M) fx -= 0.8;
    if (s.player.y < 300) fy += 0.8;
    if (s.player.y > M) fy -= 0.8;

    s.player.x += fx * 150 * 0.016;
    s.player.y += fy * 150 * 0.016;
  }, 16);

  window.__probeTimer = setInterval(() => {
    const s = g.scene.getScene('Game');
    if (!s) return;
    window.__probe.samples.push({
      t: performance.now(),
      gameMin: Math.floor(s.elapsedMs / 60000),
      hp: Math.round(s.hp),
      maxHp: s.stats?.maxHp ?? 0,
      kills: s.kills ?? 0,
      level: s.upgrades?.level ?? 0,
      enemies: s.enemies?.length ?? 0,
      heals: s.healsCollected ?? 0,
      damage: s.damageDealt ?? 0,
    });
  }, 1000);
});

const t0 = Date.now();
let lastMin = -1;
while ((Date.now() - t0) / 1000 < 1500) {
  await page.waitForTimeout(10000);
  const snap = await page.evaluate(() => {
    const s = window.__game.scene.getScene('Game');
    const samples = window.__probe.samples;
    const last = samples[samples.length - 1];
    return {
      gameMin: last?.gameMin ?? 0,
      hp: last?.hp ?? 0,
      maxHp: last?.maxHp ?? 0,
      kills: last?.kills ?? 0,
      level: last?.level ?? 0,
      enemies: last?.enemies ?? 0,
      heals: last?.heals ?? 0,
      damage: last?.damage ?? 0,
      // Level-up ставит сцену на паузу — это не смерть.
      active: s ? s.scene.isActive?.() || s.scene.isPaused?.() : false,
      gameOver: window.__game.scene
        .getScenes(true)
        .some((x) => x.scene.key === 'GameOver'),
      victory: window.__game.scene
        .getScene('GameOver')
        ?.children?.list?.filter((o) => o.type === 'Text')
        ?.map((o) => o.text)
        ?.join(' ') ?? '',
    };
  });

  if (snap.gameMin !== lastMin) {
    lastMin = snap.gameMin;
    console.log(
      `мин ${String(snap.gameMin).padStart(2)}  HP ${String(snap.hp).padStart(3)}/${snap.maxHp}  ` +
        `ур ${snap.level}  врагов ${String(snap.enemies).padStart(3)}  ` +
        `убито ${snap.kills}  еда ${snap.heals}  урон ${snap.damage}`
    );
  }

  if (!snap.active || snap.gameOver) {
    console.log(`\nЗАБЕГ ОКОНЧЕН: ${snap.victory || 'поражение'}`);
    break;
  }
  if (snap.gameMin >= 21) {
    console.log('\nДОЖИЛ ДО 20-Й МИНУТЫ');
    break;
  }
}

await browser.close();
