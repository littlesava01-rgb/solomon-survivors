/**
 * Замер боевого потока (DPS) в реальной игре.
 *
 * Нужен, чтобы выставить HP босса: по требованию игрока босса должно
 * быть можно убить обычным уроном примерно за 5 минут. «Обычный
 * урон» — это то, что реально наносит игрок с обычным набором
 * предметов, а не число из таблицы.
 *
 * Скрипт запускает игру на ускоренном времени (timeScale), имитирует
 * игрока (ходит по кругу и подбирает карточки) и печатает, сколько
 * урона нанесено за прошедшую минуту.
 *
 * Запуск: node scripts/measure_dps.mjs
 */
import { chromium } from 'playwright';

const URL = process.env.PROBE_URL ?? 'http://127.0.0.1:4177/';
// Ускорение игры ломает физику (снаряд проходит сквозь врага), поэтому
// замер идёт на реальном времени.
const SCALE = Number(process.env.PROBE_SCALE ?? 1);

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

// Ускоряем игровое время: 20 минут забега за ~2.5 реальных минуты.
await page.evaluate((scale) => {
  const scene = window.__game.scene.getScene('Game');
  scene.timeScale = scale;
  window.__probe = { lastDamage: 0, lastKills: 0, lastHp: 0, samples: [] };
  window.__probeTimer = setInterval(() => {
    const s = window.__game.scene.getScene('Game');
    if (!s) return;
    const d = s.damageDealt ?? 0;
    const k = s.kills ?? 0;
    const now = performance.now();
    window.__probe.samples.push({
      t: now,
      damage: d,
      kills: k,
      level: s.upgrades?.level ?? 0,
      hp: s.hp,
      maxHp: s.stats?.maxHp ?? 0,
      dDelta: d - window.__probe.lastDamage,
      hpLost: window.__probe.lastHp - s.hp,
      kDelta: k - window.__probe.lastKills,
    });
    window.__probe.lastDamage = d;
    window.__probe.lastKills = k;
    window.__probe.lastHp = s.hp;
  }, 1000);

  // Карточка выбора: берём первый вариант и продолжаем.
  window.__probeDrive = setInterval(() => {
    const g = window.__game;
    const lvl = g.scene.getScene('LevelUp');
    if (lvl && lvl.scene.isActive() && lvl.data_?.options?.length) {
      const opt = lvl.data_.options[0];
      lvl.data_.onChoose(opt);
      lvl.scene.resume('Game');
      lvl.scene.stop();
    }
  }, 16);
}, SCALE);

// Автопилот: уклоняется от толпы, как живой игрок. Управляем
// напрямую через сцену — так можно посчитать вектор «от врагов».
await page.evaluate(() => {
  const g = window.__game;
  window.__probeDrive = setInterval(() => {
    const s = g.scene.getScene('Game');
    if (!s || !s.player) return;

    // Здоровье поддерживаем: замеру нужно доехать до 20-й минуты.
    // Настоящая выживаемость — отдельный вопрос (см. скрипт замера
    // выживаемости), здесь она только мешает снять кривую DPS.
    if (s.hp < s.stats.maxHp) s.hp = s.stats.maxHp;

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
      const w = d < 300 ? 1 / d : 0;
      fx += (dx / d) * w;
      fy += (dy / d) * w;
    }

    // Если рядом врагов нет — идём по кругу, чтобы собирать зачётки.
    if (nearest === Infinity) {
      const t = performance.now() / 1000;
      fx = Math.cos(t * 0.5);
      fy = Math.sin(t * 0.5);
    }

    const len = Math.hypot(fx, fy);
    if (len > 0) {
      fx /= len;
      fy /= len;
    }
    // Держимся в пределах арены.
    const M = 3900;
    if (s.player.x < 300) fx += 0.8;
    if (s.player.x > M) fx -= 0.8;
    if (s.player.y < 300) fy += 0.8;
    if (s.player.y > M) fy -= 0.8;

    const speed = 150;
    s.player.x += fx * speed * 0.016;
    s.player.y += fy * speed * 0.016;
  }, 16);
});

const t0 = Date.now();
let last = null;
while ((Date.now() - t0) / 1000 < 2100) {
  await page.waitForTimeout(20000);
  const snap = await page.evaluate(() => {
    const s = window.__game.scene.getScene('Game');
    const samples = window.__probe.samples;
    const last = samples[samples.length - 1];
    return {
      gameMin: last ? Math.round((s.elapsedMs ?? 0) / 60000) : 0,
      elapsed: last ? Math.round((last.t - samples[0].t) / 1000) : 0,
      dmgPerMin: last ? last.dDelta : 0,
      killsPerMin: last ? last.kDelta : 0,
      level: last ? last.level : 0,
      hp: last ? Math.round(last.hp) : 0,
      maxHp: last ? last.maxHp : 0,
      totalDamage: last ? last.damage : 0,
      // Level-up ставит сцену на паузу — это не смерть.
      dead: s && !s.scene.isActive?.() && !s.scene.isPaused?.(),
    };
  });
  if (!snap || snap.gameMin === (last?.gameMin ?? -1)) {
    if (snap?.dead) { console.log('ИГРОК ПОГИБ'); break; }
    continue;
  }
  if (snap.gameMin > 21) break;
  last = snap;
  console.log(
    `мин ${String(snap.gameMin).padStart(2)}  урон/мин ${String(snap.dmgPerMin).padStart(6)}  ` +
      `убито/мин ${String(snap.killsPerMin).padStart(4)}  ур ${snap.level}  ` +
      `HP ${snap.hp}/${snap.maxHp}  всего ${snap.totalDamage}` +
      (snap.dead ? '  [ПОГИБ]' : '')
  );
  if (snap.dead) break;
}

// Средний урон в минуту за последние 4 игровые минуты.
const final = await page.evaluate(() => {
  const samples = window.__probe.samples;
  const tail = samples.slice(-240);
  const dmg = tail.reduce((a, b) => a + b.dDelta, 0);
  const mins = tail.length / 60;
  // Урон в минуту по каждой игровой минуте — по нему видно, как растёт
  // мощь оружия и какой DPS у босса на 15-й минуте.
  const perMinute = [];
  for (const s of samples) {
    const minute = Math.floor(s.t / 60000);
    perMinute[minute] = (perMinute[minute] ?? 0) + s.dDelta;
  }
  return {
    avgPerMin: mins > 0 ? dmg / mins : 0,
    total: samples[samples.length - 1]?.damage ?? 0,
    perMinute,
  };
});

console.log('\n=== УРОН ПО МИНУТАМ ===');
final.perMinute.forEach((v, i) => {
  if (v) console.log(`  ${String(i).padStart(2)} мин: ${Math.round(v)}`);
});
console.log('\n=== ИТОГ ===');
console.log(`Средний урон в минуту (последние 4 мин): ${final.avgPerMin.toFixed(0)}`);
console.log(`HP босса на 5 минут урона: ${Math.round(final.avgPerMin * 5)}`);
console.log(`Урон на 15-й минуте: ${Math.round(final.perMinute[14] ?? 0)} -> HP босса ${Math.round((final.perMinute[14] ?? 0) * 5)}`);

await browser.close();
