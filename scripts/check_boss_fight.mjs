/**
 * Проверка главного требования к боссу: его должно быть можно убить
 * обычным уроном примерно за 5 минут.
 *
 * Скрипт доигрывает забег до появления босса, замеряет, за сколько
 * минут босс умирает, и печатает вердикт.
 *
 * Запуск: node scripts/check_boss_fight.mjs
 */
import { chromium } from 'playwright';

const URL = process.env.PROBE_URL ?? 'http://127.0.0.1:4177/';
const BOSS_ID = process.env.PROBE_BOSS ?? 'boss-exam';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

page.on('console', (m) => {
  if (m.type() === 'error') console.log('  [ошибка страницы]', m.text());
});
page.on('pageerror', (e) => console.log('  [исключение]', e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  window.__game.scene.start('Game');
});
await page.waitForFunction(() => {
  const g = window.__game;
  return g?.scene?.getScene('Game')?.scene?.isActive?.() === true;
});

// Автопилот: уклоняется от толпы, но к боссу идёт — иначе босса
// никто не будет бить и замер бессмыслен.
await page.evaluate(() => {
  const g = window.__game;
  window.__state = { boss: null, bossHp: 0, bossMax: 0, born: 0, dead: false };
  window.__probeDrive = setInterval(() => {
    const s = g.scene.getScene('Game');
    if (!s || !s.player) return;

    const lvl = g.scene.getScene('LevelUp');
    if (lvl && lvl.scene.isActive() && lvl.data_?.options?.length) {
      const opt = lvl.data_.options[0];
      // Вызываем внутренний choose() сцены: он сам применяет выбор,
      // снимает паузу и закрывает себя.
      lvl.choose(opt);
      return;
    }

    // Ищем босса.
    const boss = s.enemies.find((e) => e.state.def.isBoss);
    if (boss) {
      window.__state.boss = true;
      window.__state.bossHp = boss.state.hp;
      window.__state.bossMax = boss.state.maxHp;
      if (!window.__state.born) window.__state.born = s.elapsedMs;
    } else if (window.__state.boss && !window.__state.dead) {
      window.__state.dead = true;
      window.__state.diedAt = s.elapsedMs;
    }

    // К боссу — в упор, остальное — в стороны.
    let fx = 0;
    let fy = 0;
    if (boss) {
      const dx = boss.x - s.player.x;
      const dy = boss.y - s.player.y;
      const d = Math.hypot(dx, dy) || 1;
      fx = dx / d;
      fy = dy / d;
      // Держимся на расстоянии, а не лезем вплотную.
      if (d < 140) {
        fx = -fx * 0.4;
        fy = -fy * 0.4;
      }
    } else {
      for (const e of s.enemies) {
        const dx = s.player.x - e.x;
        const dy = s.player.y - e.y;
        const d = Math.hypot(dx, dy);
        if (d < 1) continue;
        const w = d < 320 ? 1 / d : 0;
        fx += (dx / d) * w;
        fy += (dy / d) * w;
      }
      if (fx === 0 && fy === 0) {
        const t = performance.now() / 1000;
        fx = Math.cos(t * 0.5);
        fy = Math.sin(t * 0.5);
      }
    }

    const len = Math.hypot(fx, fy);
    if (len > 0) {
      fx /= len;
      fy /= len;
    }
    s.player.x += fx * 150 * 0.016;
    s.player.y += fy * 150 * 0.016;
  }, 16);
});

// Ждём появления босса. Ускоряем время до 4:30, чтобы не ждать 5 минут.
console.log('Ждём босса...');
// Ускоряем игровое время: ждать 5 реальных минут ради одного замера
// дорого, а шаг физики остаётся прежним (timeScale идёт под-шагами).
await page.evaluate(() => {
  window.__game.scene.getScene('Game').timeScale = 5;
});

// Ждём, печатая игровое время: так видно, идёт ли время вообще.
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(3000);
  const info = await page.evaluate(() => {
    const s = window.__game.scene.getScene('Game');
    return {
      min: ((s?.elapsedMs ?? 0) / 60000).toFixed(2),
      enemies: s?.enemies?.length ?? 0,
      bosses: s?.enemies?.filter((e) => e.state.def.isBoss).length ?? 0,
      active: s?.scene?.isActive?.(),
      paused: s?.scene?.isPaused?.(),
      spawned: s?.spawner?.totalSpawned ?? 0,
    };
  });
  console.log(`  ожидание: ${info.min} мин, врагов ${info.enemies}, боссов ${info.bosses}, спавн ${info.spawned}`);
  if (info.bosses > 0) break;
}

// Считаем бой в реальном времени: иначе «5 минут» измерялись бы в
// ускоренных минутах и ничего не значили бы.
await page.evaluate(() => {
  window.__game.scene.getScene('Game').timeScale = 1;
});

const born = await page.evaluate(() => {
  const s = window.__game.scene.getScene('Game');
  const boss = s.enemies.find((e) => e.state.def.isBoss);
  return {
    id: boss.state.def.id,
    hp: boss.state.hp,
    maxHp: boss.state.maxHp,
    at: s.elapsedMs,
    dps: s.damageDealt,
  };
});
console.log(
  `Босс ${born.id}: HP ${born.hp} (макс ${born.maxHp}), ` +
    `появился на ${(born.at / 60000).toFixed(2)} минуте`
);

// Считаем, сколько минут босс живёт. Скорость стрельбы и урон
// считаем в реальном времени.
const start = Date.now();
let last = null;
let result = null;
while ((Date.now() - start) / 1000 < 900) {
  await page.waitForTimeout(5000);
  const snap = await page.evaluate(() => {
    const s = window.__game.scene.getScene('Game');
    const boss = s.enemies.find((e) => e.state.def.isBoss);
    return {
      alive: !!boss,
      hp: boss?.state.hp ?? 0,
      bossDist: boss ? Math.round(Math.hypot(boss.x - s.player.x, boss.y - s.player.y)) : -1,
      enemies: s.enemies.length,
      maxHp: boss?.state.maxHp ?? 0,
      elapsedMs: s.elapsedMs,
      damage: s.damageDealt,
      dpsBuffer: s.damagePerSecond ?? [],
      gameOver: window.__game.scene
        .getScenes(true)
        .some((x) => x.scene.key === 'GameOver'),
    };
  });

  if (last) {
    const perSec = snap.damage - last.damage;
    console.log(
      `  ${(snap.elapsedMs / 60000).toFixed(2)} мин  HP ${snap.hp}/${snap.maxHp}  ` +
        `до босса ${snap.bossDist}px  врагов ${snap.enemies}  урон ${perSec.toFixed(0)}`
    );
  }
  last = snap;

  if (!snap.alive) {
    result = { died: true, minutes: (snap.elapsedMs - born.at) / 60000, hp: snap.maxHp };
    break;
  }
  if (snap.gameOver) {
    result = { died: false, reason: 'забег закончился', hp: snap.maxHp };
    break;
  }
}

console.log('\n=== РЕЗУЛЬТАТ ===');
if (result?.died) {
  console.log(`Босс убит за ${result.minutes.toFixed(2)} минуты (HP ${result.hp}).`);
  console.log(
    result.minutes >= 3.5 && result.minutes <= 6.5
      ? 'OK: примерно 5 минут, как и требовалось.'
      : 'НЕ ОК: сильно отличается от 5 минут.'
  );
} else {
  console.log(`Босс не убит: ${result?.reason ?? 'нет данных'}`);
}

await browser.close();
