/**
 * Игровая сцена — боевая система.
 *
 * Ядро геймплея в духе Vampire Survivors:
 *   движение -> оружие бьёт само -> враги падают -> собираешь зачётки ->
 *   растёшь в уровне -> выбираешь карточку -> снова.
 *
 * Оптимизации: пул снарядов, пространственная сетка для коллизий.
 */
import Phaser from 'phaser';
import {
  ARENA_SPAWN,
  CAMERA,
  PALETTE,
  PLAYER,
  RUN,
  WORLD,
  isMobile,
} from '../config/gameConfig';
import { BOSSES, ENEMIES, type BossDef } from '../data/enemies';
import { Enemy } from '../entities/Enemy';
import { EnemyProjectile } from '../entities/EnemyProjectile';
import { Projectile } from '../entities/Projectile';
import { HealPickup, type HealSprite } from '../entities/HealPickup';
import { XPOrb } from '../entities/XPOrb';
import { SpawnManager } from '../managers/SpawnManager';
import { WeaponManager } from '../managers/WeaponManager';
import { SpatialGrid } from '../systems/SpatialGrid';
import { ArenaRenderer, type ArenaVisual } from '../systems/ArenaRenderer';
import { PersistentEffects } from '../systems/PersistentEffects';
import { UpgradeSystem, type UpgradeOption } from '../systems/UpgradeSystem';

/** Имена боссов — для сообщения «не убит в срок». */
const BOSS_NAMES: Record<string, string> = {
  'boss-exam': 'Контрольная',
  'boss-diary': 'Дневник с двойками',
  'boss-diploma': 'Диплом',
};

/** Характеристики игрока во время забега. */
interface PlayerRuntimeStats {
  maxHp: number;
  speedMultiplier: number;
  pickupMultiplier: number;
  magnetMultiplier: number;
  armor: number;
  regenPerSecond: number;
}

export class GameScene extends Phaser.Scene {
  /** Характеристики игрока с учётом пассивок. */
  private stats: PlayerRuntimeStats = {
    maxHp: PLAYER.maxHp,
    speedMultiplier: 1,
    pickupMultiplier: 1,
    magnetMultiplier: 1,
    armor: 0,
    regenPerSecond: 0,
  };

  private player!: Phaser.GameObjects.Image;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;

  private readonly enemies: Enemy[] = [];
  private readonly projectiles: Projectile[] = [];
  private readonly enemyProjectiles: EnemyProjectile[] = [];
  private readonly orbs: XPOrb[] = [];
  /** Предметы, восстанавливающие здоровье. */
  private readonly heals: HealPickup[] = [];
  private readonly grid = new SpatialGrid<Enemy>(160);

  private readonly weapons = new WeaponManager();
  /** Менеджер спавна — доступен снаружи для тестов и отладки. */
  readonly spawner = new SpawnManager();
  /** Постоянные эффекты: орбита ластиков, кляксы и лужи краски. */
  private effects!: PersistentEffects;
  private upgrades!: UpgradeSystem;

  private elapsedMs = 0;
  private kills = 0;
  private hp: number = PLAYER.maxHp;
  private damageMultiplier = 1;

  /**
   * Неуязвимость после удара (мс). Без неё касание врага наносит урон
   * каждый кадр: игрок умирает за два кадра от одного тетради.
   */
  private invulnerableUntil = 0;
  /** Таймер мигания при получении урона. */
  private hurtFlash = 0;
  /** Накопленный дробный регенерационный урон. */
  private regenAccumulator = 0;
  /** Сколько выстрелов сделали враги за забег — для баланса и тестов. */
  enemyShotsFired = 0;
  /** Сколько врагов задело чертой линейки — для тестов. */
  beamHits = 0;
  /** Сколько зачёток собрано — для баланса и тестов. */
  orbsCollected = 0;
  /** Сколько лечебных предметов подобрано — для баланса и тестов. */
  healsCollected = 0;
  /** Сколько всего нанесено урона врагам — для замера DPS. */
  damageDealt = 0;
  /**
   * Урон, нанесённый по одной цели за секунду.
   *
   * Отдельный счётчик от damageDealt: тот считает ВСЕ попадания, а
   * зоны и снаряды с пробитием задевают по нескольку врагов, и сумма
   * разрастается. А босс — он один, и получает по одному попаданию.
   * Именно «урон по одной цели» и есть то, чем босса приходится
   * убивать пять минут.
   */
  private damageToPrimary = 0;
  /**
   * Урон по секундам: кольцевой буфер последних DPS_WINDOW_SECONDS секунд.
   *
   * По нему считается, сколько урона игрок наносит в минуту, — а по
   * этому числу выставляется HP босса. Босс должен жить столько, сколько
   * «обычного урона» на 5 минут, а «обычный урон» у игрока свой на
   * каждой минуте забега.
   */
  private readonly damagePerSecond: number[] = [];
  /** Урон по одной цели по секундам — по нему считается HP босса. */
  private readonly primaryPerSecond: number[] = [];
  /** Урон, накопленный внутри текущей секунды. */
  private damageSecondAccumulator = 0;
  /** Счётчик урона на момент начала текущей секунды. */
  private damageAtSecondStart = 0;
  /** Урон по одной цели, накопленный внутри текущей секунды. */
  private primarySecondAccumulator = 0;
  /** Счётчик урона по одной цели на момент начала секунды. */
  private primaryAtSecondStart = 0;
  /** Сколько миллисекунд идёт текущая секунда. */
  private damageSecondTimer = 0;
  /** Сколько секунд урона держим в буфере. */
  private static readonly DPS_WINDOW_SECONDS = 90;
  /**
   * Живые боссы: id и момент появления.
   *
   * Нужен, чтобы проиграть, если босс не убит в отведённое ему окно.
   */
  private readonly activeBosses = new Map<string, number>();

  // Джойстик (мобильные).
  private stickCenter = { x: 0, y: 0 };
  private stickActive = false;
  private stickKnob?: Phaser.GameObjects.Image;
  private stickBase?: Phaser.GameObjects.Image;

  // HUD.
  private hudText!: Phaser.GameObjects.Text;
  private xpBar!: Phaser.GameObjects.Rectangle;
  private hpBar!: Phaser.GameObjects.Rectangle;

  constructor() {
    super('Game');
  }

  create(): void {
    const mobile = isMobile();

    this.cameras.main.setBackgroundColor(PALETTE.cold);
    this.physics.world.setBounds(0, 0, WORLD.width, WORLD.height);

    this.upgrades = new UpgradeSystem(this.weapons);
    this.effects = new PersistentEffects(this);
    this.weapons.effects = this.effects;
    this.upgrades.apply({
      kind: 'weapon',
      id: 'pencil',
      title: '',
      description: '',
      icon: 'wpn-pencil',
      weaponId: 'pencil',
    });
    this.elapsedMs = 0;
    this.kills = 0;
    this.hp = PLAYER.maxHp;
    this.damageMultiplier = 1;
    this.healsCollected = 0;
    this.damageDealt = 0;
    this.damagePerSecond.length = 0;
    this.primaryPerSecond.length = 0;
    this.damageSecondAccumulator = 0;
    this.damageAtSecondStart = 0;
    this.primarySecondAccumulator = 0;
    this.primaryAtSecondStart = 0;
    this.damageToPrimary = 0;
    this.damageSecondTimer = 0;
    this.activeBosses.clear();
    this.heals.length = 0;
    this.stats = {
      maxHp: PLAYER.maxHp,
      speedMultiplier: 1,
      pickupMultiplier: 1,
      magnetMultiplier: 1,
      armor: 0,
      regenPerSecond: 0,
    };

    this.arena = new ArenaRenderer(this).draw();

    // Слой теней — под врагами, но над полом и декором.
    this.shadowLayer = this.add.graphics().setDepth(-80);

    // Старт — не в центре мира: центр арены попадает точно на стык
    // биомов, и игрок сразу оказывается на шве. Берём середину
    // «уличной» зоны (см. src/data/biomeLayout.json).
    this.player = this.add
      .image(ARENA_SPAWN.x, ARENA_SPAWN.y, 'solomon-idle')
      .setScale(PLAYER.spriteScale)
      .setDepth(10);
    this.physics.add.existing(this.player);

    this.cameras.main.startFollow(this.player, true, CAMERA.lerp, CAMERA.lerp);
    this.cameras.main.setZoom(mobile ? CAMERA.zoomMobile : CAMERA.zoomDesktop);

    // Ввод.
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys('W,A,S,D') as Record<
      string,
      Phaser.Input.Keyboard.Key
    >;
    if (mobile) this.setupJoystick();

    this.buildHud();

    this.input.keyboard!.on('keydown-ESC', () => this.scene.start('Menu'));

    // Арена — это сотни объектов; без уборки они копятся между забегами.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.shutdownArena());
  }

  /** Отрисовка арены: пол по зонам, декор, свет. */
  private arena?: ArenaVisual;

  /** Общий слой теней под врагами и игроком. */
  private shadowLayer?: Phaser.GameObjects.Graphics;

  /** Уборка арены при выходе из сцены. */
  private shutdownArena(): void {
    this.arena?.destroy();
    this.arena = undefined;
  }

  private buildHud(): void {
    const { width } = this.scale;

    this.add
      .rectangle(width / 2, 10, width - 24, 14, 0x0f172a, 0.85)
      .setScrollFactor(0)
      .setDepth(100);
    this.xpBar = this.add
      .rectangle(width / 2 - (width - 24) / 2, 10, 0, 14, 0x38bdf8, 1)
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(101);

    this.add
      .rectangle(width / 2, 30, 220, 10, 0x0f172a, 0.85)
      .setScrollFactor(0)
      .setDepth(100);
    this.hpBar = this.add
      .rectangle(width / 2 - 110, 30, 220, 10, 0xf97316, 1)
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(101);

    this.hudText = this.add
      .text(12, 46, '', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '15px',
        color: PALETTE.cream,
        backgroundColor: '#00000066',
        padding: { x: 8, y: 6 },
      })
      .setScrollFactor(0)
      .setDepth(100);
  }

  private setupJoystick(): void {
    const { width, height } = this.scale;
    const radius = 70;
    this.stickCenter = { x: 110, y: height - 110 };
    this.stickBase = this.add
      .image(this.stickCenter.x, this.stickCenter.y, 'ui-target')
      .setAlpha(0.25)
      .setDisplaySize(radius * 2, radius * 2)
      .setScrollFactor(0)
      .setDepth(99);
    this.stickKnob = this.add
      .image(this.stickCenter.x, this.stickCenter.y, 'solomon')
      .setAlpha(0.55)
      .setDisplaySize(44, 44)
      .setScrollFactor(0)
      .setDepth(100);

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.x > width * 0.5 || pointer.y < height * 0.45) return;
      this.stickActive = true;
      this.stickCenter = { x: pointer.x, y: pointer.y };
      this.stickBase!.setPosition(pointer.x, pointer.y);
      this.stickKnob!.setPosition(pointer.x, pointer.y);
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.stickActive) return;
      const dx = pointer.x - this.stickCenter.x;
      const dy = pointer.y - this.stickCenter.y;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, radius);
      const nx = dist > 0 ? dx / dist : 0;
      const ny = dist > 0 ? dy / dist : 0;
      this.stickKnob!.setPosition(
        this.stickCenter.x + nx * clamped,
        this.stickCenter.y + ny * clamped
      );
    });

    this.input.on('pointerup', () => {
      this.stickActive = false;
      this.stickKnob!.setPosition(this.stickCenter.x, this.stickCenter.y);
    });
  }

  /**
   * Множитель скорости времени. 1 — обычная игра.
   *
   * Нужен замеру баланса: 20 минут забега приходится прогонять
   * много раз, и ждать реальное время каждый раз невозможно.
   */
  timeScale = 1;

  override update(_time: number, delta: number): void {
    // Ускоренное время идёт несколькими шагами по 50 мс, а не одним
    // большим: иначе снаряд за кадр пролетает 96 пикселей и проходит
    // сквозь врага мимо попадания.
    const step = Math.min(delta, 50);
    const steps = Math.max(1, Math.round(this.timeScale));
    for (let i = 0; i < steps; i++) {
      this.step(step);
      // Сцена могла уйти на другой экран (level-up, конец забега).
      if (!this.scene.isActive()) return;
    }
  }

  /** Один шаг игрового цикла. */
  private step(dt: number): void {
    this.elapsedMs += dt;

    // Раскладываем накопленный урон по секундам.
    this.damageSecondAccumulator += this.damageDealt - this.damageAtSecondStart;
    this.damageAtSecondStart = this.damageDealt;
    this.primarySecondAccumulator +=
      this.damageToPrimary - this.primaryAtSecondStart;
    this.primaryAtSecondStart = this.damageToPrimary;
    this.damageSecondTimer += dt;
    if (this.damageSecondTimer >= 1000) {
      this.damageSecondTimer -= 1000;
      this.damagePerSecond.push(this.damageSecondAccumulator);
      this.damageSecondAccumulator = 0;
      this.primaryPerSecond.push(this.primarySecondAccumulator);
      this.primarySecondAccumulator = 0;
      if (this.damagePerSecond.length > GameScene.DPS_WINDOW_SECONDS) {
        this.damagePerSecond.shift();
      }
    }

    this.updatePlayerMovement(dt);
    this.updateSpawning(dt);
    this.updateEnemies(dt);
    this.updateWeapons(dt);
    this.updateProjectiles(dt);
    this.updateEnemyProjectiles(dt);
    this.updateOrbs(dt);
    this.updateHeals(dt);
    this.updateRegen(dt);

    // Босс не убит в срок — забег проигран.
    if (this.checkBossDeadline()) return;

    // Двадцать минут выдержаны — победа.
    if (this.elapsedMs >= this.runDurationMs) {
      this.onRunComplete();
      return;
    }

    this.updateHud();
  }

  /** Регенерация из пассивки «Регенерация». */
  private updateRegen(dt: number): void {
    if (this.stats.regenPerSecond <= 0) return;
    this.regenAccumulator += (this.stats.regenPerSecond * dt) / 1000;
    if (this.regenAccumulator >= 1) {
      const whole = Math.floor(this.regenAccumulator);
      this.regenAccumulator -= whole;
      this.healPlayer(whole);
    }
  }

  private updatePlayerMovement(dt: number): void {
    let vx = 0;
    let vy = 0;
    if (this.cursors.left.isDown || this.keys.A.isDown) vx -= 1;
    if (this.cursors.right.isDown || this.keys.D.isDown) vx += 1;
    if (this.cursors.up.isDown || this.keys.W.isDown) vy -= 1;
    if (this.cursors.down.isDown || this.keys.S.isDown) vy += 1;

    if (this.stickActive && this.stickKnob) {
      const dx = this.stickKnob.x - this.stickCenter.x;
      const dy = this.stickKnob.y - this.stickCenter.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 4) {
        const norm = Math.min(dist, 70) / 70;
        vx = (dx / dist) * norm;
        vy = (dy / dist) * norm;
      }
    }

    const len = Math.hypot(vx, vy);
    if (len > 0) {
      vx /= len;
      vy /= len;
      const speed = PLAYER.speed * this.stats.speedMultiplier * this.effects.slowAt(this.player.x, this.player.y);
      this.player.x += vx * speed * (dt / 1000);
      this.player.y += vy * speed * (dt / 1000);
      const bob = Math.sin(this.elapsedMs / 120) * 0.02;
      this.player.setScale(PLAYER.spriteScale * (1 + bob), PLAYER.spriteScale * (1 - bob));
    } else {
      this.player.setScale(PLAYER.spriteScale);
    }

    // Мигание при получении урона.
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      this.player.setAlpha(Math.sin(this.elapsedMs / 40) > 0 ? 0.35 : 1);
    } else {
      this.player.setAlpha(1);
    }
  }

  private updateSpawning(dt: number): void {
    // Боссы появляются по расписанию, а не по общему таймеру.
    const boss = this.spawner.claimBoss(this.elapsedMs);
    if (boss) {
      const angle = Math.random() * Math.PI * 2;
      this.spawnBoss(boss, this.player.x + Math.cos(angle) * 520, this.player.y + Math.sin(angle) * 520);
      return;
    }

    const wave = this.spawner.next(
      this.elapsedMs,
      this.player.x,
      this.player.y,
      this.enemies.length,
      dt
    );
    if (!wave) return;

    // Пачка врагов: все сразу, но вытянутая в глубину.
    for (const decision of wave.decisions) {
      const enemy = new Enemy(
        this,
        decision.def,
        decision.x,
        decision.y,
        decision.hpMultiplier,
        decision.speedMultiplier
      );
      this.enemies.push(enemy);
    }
  }

  /**
   * Сколько урона в минуту наносит игрок прямо сейчас.
   *
   * Считается по последним 90 секундам забега. Ранние минуты отбрасываются:
   * в начале у игрока одно оружие, и по нему судить о силе билда нельзя.
   */
  private playerDpsPerMinute(): number {
    // Урон по одной цели: босс — он одна цель, и получает ровно столько.
    // Суммарный урон не годится: зоны бьют по десятку врагов сразу,
    // и по боссу достаётся доля.
    const window = this.primaryPerSecond.slice(-60);
    if (window.length < 20) return 0;
    const total = window.reduce((a, b) => a + b, 0);
    return (total / window.length) * 60;
  }

  /**
   * HP босса подбирается под силу игрока.
   *
   * Требование: босса должно быть можно убить обычным уроном примерно
   * за 5 минут. «Обычный урон» у игрока свой на каждой минуте забега —
   * на 5-й минуте это одно оружие, на 15-й уже четыре-пять. Поэтому HP
   * считается от замера DPS: сколько игрок наносит в минуту, столько
   * босс и должен продержаться.
   *
   * Табличное HP в src/data/enemies.ts — база, от которой считается
   * множитель: слабый билд не даёт боссу с 1600 HP на пяти минутах.
   */
  private bossHpFor(boss: BossDef): number {
    const dps = this.playerDpsPerMinute();
    const baseMinutes = 5;

    // Если замеров ещё мало (первые минуты), берём базовое значение.
    if (dps <= 0) return boss.hp;

    // Поправка на рост силы за время боя: пока игрок бьёт босса, он
    // качается, и DPS растёт. Замеры:
    //   без поправки — босс умирал за 3.15 минуты (сила выросла);
    //   с поправкой 1.6 — босс не умирал за 5 минут (слишком живучий).
    // Отсюда 1.25: бой длится около пяти минут.
    const scaled = Math.round(dps * baseMinutes * 1.25);

    // Не опускаемся ниже трети базы и не уходим выше тройного потолка:
    // иначе плохой билд или внезапно удачный дают дикий разброс.
    return Math.max(
      Math.round(boss.hp * 0.34),
      Math.min(scaled, Math.round(boss.hp * 3))
    );
  }

  /** Спавн босса с эффектом появления. */
  private spawnBoss(boss: BossDef, x: number, y: number): void {
    const hp = this.bossHpFor(boss);
    const enemy = new Enemy(this, { ...boss, hp }, x, y, 1, 1);
    this.enemies.push(enemy);
    // Запоминаем момент появления: через 5 минут после него босс
    // должен быть убит, иначе забег проигран.
    this.activeBosses.set(boss.id, this.elapsedMs);
    // Круг-предупреждение на месте появления.
    const ring = this.add.graphics().setDepth(3);
    ring.lineStyle(4, 0xf97316, 1);
    ring.strokeCircle(0, 0, 90);
    ring.setPosition(x, y);
    this.tweens.add({
      targets: ring,
      scale: 1.6,
      alpha: 0,
      duration: 700,
      onComplete: () => ring.destroy(),
    });

    // Текст с именем босса.
    const label = this.add
      .text(x, y - 110, boss.name, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '22px',
        color: '#f97316',
        stroke: '#7c2d12',
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(11);
    this.tweens.add({
      targets: label,
      y: y - 130,
      alpha: 0,
      delay: 1200,
      duration: 900,
      onComplete: () => label.destroy(),
    });
  }

  /**
   * Спавнит босса по id в заданной точке.
   *
   * Публичный метод: нужен для тестов (дедлайн босса) и для замеров.
   */
  spawnBossById(id: string, x: number, y: number): void {
    const boss = BOSSES.find((b) => b.id === id);
    if (!boss) return;
    this.spawnBoss(boss, x, y);
  }

  /**
   * Роняет лечебный предмет в заданной точке.
   *
   * Публичный метод: нужен для тестов (подбор лута) и для замеров.
   */
  spawnHeal(x: number, y: number, amount = 20, sprite: HealSprite = 'pickup-apple'): void {
    this.heals.push(new HealPickup(this, x, y, amount, sprite));
  }

  /**
   * Спавнит врага по id в заданной точке.
   *
   * Публичный метод: нужен для боссов (по расписанию) и для тестов.
   */
  spawnEnemy(id: string, x: number, y: number): void {
    const def = ENEMIES.find((e) => e.id === id);
    if (!def) return;
    const decision = this.spawner.spawnSpecific(def, x, y);
    this.enemies.push(
      new Enemy(
        this,
        decision.def,
        decision.x,
        decision.y,
        decision.hpMultiplier,
        decision.speedMultiplier
      )
    );
  }

  private updateEnemies(dt: number): void {
    // Перестраиваем сетку раз в кадр — она отражает текущие позиции.
    this.grid.clear();
    for (const e of this.enemies) this.grid.insert(e);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      const dead = enemy.update(dt, this.player.x, this.player.y);
      if (dead) {
        this.onEnemyKilled(enemy);
        enemy.destroy();
        this.enemies.splice(i, 1);
        continue;
      }

      // Касание игрока — урон.
      const dist = Math.hypot(enemy.x - this.player.x, enemy.y - this.player.y);
      if (dist < enemy.state.def.radius + 18) {
        this.damagePlayer(enemy.state.def.damage);
      }
    }

    this.updateEnemyShooting(dt);
    this.drawEnemyShadows();
  }

  /**
   * Тени под врагами и под игроком.
   *
   * На снежном полу белый мел и тетрадь сливаются с фоном: контур
   * теряется, и в толпе не разобрать, кто где. Тень — самый дешёвый
   * способ вернуть силуэт: одна общая Graphics на всех, перерисовывается
   * раз в кадр.
   */
  private drawEnemyShadows(): void {
    if (!this.shadowLayer) return;
    const g = this.shadowLayer;
    g.clear();
    g.fillStyle(0x0b1220, 0.3);

    for (const enemy of this.enemies) {
      const r = enemy.state.def.radius;
      // Тень чуть ниже центра — как будто светит сверху-слева.
      g.fillEllipse(enemy.x + 3, enemy.y + r * 0.35, r * 2.1, r * 1.25);
    }

    // Игрок — тень поярче, чтобы его всегда было видно.
    g.fillStyle(0x0b1220, 0.4);
    g.fillEllipse(this.player.x + 4, this.player.y + 22, 56, 30);
  }

  /**
   * Враги-стрелки и тяжёлые атакуют игрока.
   *
   * Линейка бьёт мгновенной чертой через всю арену (это её характер),
   * дневник — страницей, учебник — веером страниц.
   */
  private updateEnemyShooting(dt: number): void {
    // Собираем убитых отдельно: массив нельзя менять во время обхода.
    const doomed: Enemy[] = [];

    for (const enemy of this.enemies) {
      const kind = enemy.state.def.kind;
      if (kind !== 'shooter' && kind !== 'tank') continue;

      const isTank = kind === 'tank';
      const isRuler = enemy.state.def.id === 'ruler';

      // Учебник стреляет реже и веером, остальные — точно в цель.
      const cooldown = isTank ? 3200 : 2200;
      const count = isTank ? 3 : 1;
      const damage = isTank
        ? Math.round(enemy.state.def.damage * 0.6)
        : Math.round(enemy.state.def.damage * 0.5);

      enemy.state.shootTimer -= dt;
      if (enemy.state.shootTimer > 0) continue;
      enemy.state.shootTimer = cooldown + Math.random() * 800;

      // Стреляет только вблизи — иначе бессмысленно.
      const dist = Math.hypot(enemy.x - this.player.x, enemy.y - this.player.y);
      if (dist > 520) continue;

      const angle = Math.atan2(enemy.state.aimDy, enemy.state.aimDx);

      if (isRuler) {
        // Линейка: мгновенная черта через всех на линии.
        this.enemyShotsFired += 1;
        doomed.push(...this.fireRulerBeam(enemy.x, enemy.y, angle, damage));
        continue;
      }

      this.enemyShotsFired += count;
      for (let i = 0; i < count; i++) {
        const spread = count > 1 ? (i - (count - 1) / 2) * 0.35 : 0;
        const a = angle + spread;
        this.enemyProjectiles.push(
          new EnemyProjectile(
            this,
            enemy.x,
            enemy.y,
            'proj-page',
            Math.cos(a),
            Math.sin(a),
            damage,
            isTank ? 150 : 200
          )
        );
      }
    }

    // Убираем убитых из чертой.
    for (const enemy of doomed) {
      const idx = this.enemies.indexOf(enemy);
      if (idx < 0) continue;
      this.onEnemyKilled(enemy);
      enemy.destroy();
      this.enemies.splice(idx, 1);
    }
  }

  /**
   * Черта линейки: бьёт всех врагов, попавших на линию.
   * Возвращает список убитых — массив врагов трогает вызывающий код.
   */
  private fireRulerBeam(
    x: number,
    y: number,
    angle: number,
    damage: number
  ): Enemy[] {
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const length = 900;
    const halfWidth = 26;
    const killed: Enemy[] = [];

    // Показываем саму черту.
    const beam = this.add.graphics().setDepth(9);
    beam.lineStyle(6, 0xfde68a, 0.95);
    beam.lineBetween(x, y, x + dirX * length, y + dirY * length);
    this.tweens.add({
      targets: beam,
      alpha: 0,
      duration: 220,
      onComplete: () => beam.destroy(),
    });

    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      // Расстояние от врага до прямой.
      const rx = enemy.x - x;
      const ry = enemy.y - y;
      const along = rx * dirX + ry * dirY;
      if (along < 0 || along > length) continue;
      const perp = Math.abs(rx * dirY - ry * dirX);
      if (perp > halfWidth + enemy.radius) continue;

      // Считаем попадания — по ним тест проверяет, что черта бьёт
      // по линии, не гадая, доживёт ли цель до конца теста.
      this.beamHits += 1;

      this.damageDealt += damage;
      if (enemy.takeDamage(damage)) {
        killed.push(enemy);
      }
    }
    return killed;
  }

  /** Движение снарядов врага и попадания по игроку. */
  private updateEnemyProjectiles(dt: number): void {
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      p.update(dt);

      const dist = Math.hypot(p.x - this.player.x, p.y - this.player.y);
      if (dist < p.radius + 16) {
        this.damagePlayer(p.damage);
        p.destroy();
        this.enemyProjectiles.splice(i, 1);
        continue;
      }

      // Улетел за пределы мира или протух.
      if (p.age > 4000 || p.x < 0 || p.y < 0 || p.x > WORLD.width || p.y > WORLD.height) {
        p.destroy();
        this.enemyProjectiles.splice(i, 1);
      }
    }
  }

  private onEnemyKilled(enemy: Enemy): void {
    this.kills += 1;

    // Убитый босс больше не грозит сорвать забег.
    if (enemy.state.def.isBoss) {
      this.activeBosses.delete(enemy.state.def.id);
    }

    // Зачётка выпадает из врага.
    this.orbs.push(new XPOrb(this, enemy.x, enemy.y, enemy.state.def.xp));

    // Ластик при смерти делится на два поменьше.
    if (enemy.state.def.kind === 'splitter') {
      this.spawnSplitter(enemy);
    }

    // Рюкзак роняет сумку и даёт немного HP.
    if (enemy.state.def.kind === 'dropper') {
      const satchel = this.add.image(enemy.x, enemy.y, 'pickup-satchel').setDepth(5);
      this.tweens.add({
        targets: satchel,
        y: enemy.y - 24,
        duration: 400,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut',
      });
      this.healPlayer(15);
    }

    // Иногда из врага выпадает еда: яблоко, термос или банка варенья.
    // Подбирается проходом рядом и восстанавливает здоровье.
    this.maybeDropHeal(enemy);

    // Краска оставляет лужу, которая замедляет.
    if (enemy.state.def.kind === 'swarm' && enemy.state.def.id === 'ink') {
      this.effects.addZone('wpn-ink-splat', enemy.x, enemy.y, 55, 0, 6000);
    }

    // Вспышка попадания.
    const flash = this.add.image(enemy.x, enemy.y, 'fx-hit-flash').setDepth(7);
    this.tweens.add({
      targets: flash,
      alpha: 0,
      scale: 1.6,
      duration: 220,
      onComplete: () => flash.destroy(),
    });
  }

  /**
   * Шанс, что из врага выпадет лечебный предмет.
   *
   * Чем живучее враг, тем выше шанс: из толпы мусора еда выпадает
   * редко, из одиночных сильных врагов — заметно чаще. Боссы роняют
   * предмет всегда.
   */
  private maybeDropHeal(enemy: Enemy): void {
    const def = enemy.state.def;
    // Шанс подобран так, чтобы лут возвращал примерно столько же HP,
    // сколько толпа съедает за минуту: игрок держится на 100 HP весь
    // забег, но не за счёт бесконечного запаса — еда его поддерживает.
    //
    // Замер: около 60 убийств в минуту на пике. Базовые 5% дают три
    // предмета в минуту — примерно 55 HP лечения, столько же, сколько
    // даёт толпа. Босс роняет еду всегда.
    let chance = 0.05;
    if (def.isBoss) chance = 1;
    else if (def.kind === 'dropper') chance = 0.6;
    else if (def.hp >= 6) chance = 0.08;

    if (Math.random() > chance) return;

    const roll = Math.random();
    const sprite: HealSprite =
      roll < 0.5 ? 'pickup-apple' : roll < 0.8 ? 'pickup-thermos' : 'pickup-jam';
    // Яблоко лечит меньше, варенье — больше.
    const heal = sprite === 'pickup-apple' ? 12 : sprite === 'pickup-thermos' ? 18 : 25;

    this.heals.push(new HealPickup(this, enemy.x, enemy.y, heal, sprite));
  }

  /** Обновление лечебного лута: тянется к игроку и подбирается. */
  private updateHeals(dt: number): void {
    // Радиус подбора лута шире, чем у зачёток: еда важнее опыта, а в
    // толпе из трёхсот врагов зачётки ищутся интуитивно, еда — нет.
    const pickupRange = Math.max(90, PLAYER.pickupRange * this.stats.pickupMultiplier);
    for (let i = this.heals.length - 1; i >= 0; i--) {
      const heal = this.heals[i];
      heal.update(dt, this.player.x, this.player.y);

      const dist = Math.hypot(heal.x - this.player.x, heal.y - this.player.y);
      if (dist < pickupRange) {
        this.healPlayer(heal.heal);
        this.healsCollected += 1;
        heal.destroy();
        this.heals.splice(i, 1);
        continue;
      }

      // Предметы не висят вечно.
      if (heal.age > 20000) {
        heal.destroy();
        this.heals.splice(i, 1);
      }
    }
  }

  /**
   * Ластик делится на два меньших.
   *
   * Дети — обычные враги (kind: 'swarm'), а не делилки. Раньше они
   * наследовали kind: 'splitter', и каждый из них при смерти делился
   * ещё на два: врагов становилось 2, 4, 8... За пять минут на арене
   * оказывалось больше полутора тысяч врагов, а игрок физически не мог
   * их убить — урон не попадал по цели.
   */
  private spawnSplitter(enemy: Enemy): void {
    const def = enemy.state.def;
    for (let i = 0; i < 2; i++) {
      const angle = (Math.PI * 2 * i) / 2 + Math.random();
      // Дети не боссы и не делилки: иначе босс-Дневник размножался бы
      // на куски того же размера, а его осколки — ещё.
      const childId = `${def.id}-split`;
      const child = new Enemy(
        this,
        {
          ...def,
          id: childId,
          name: def.name,
          kind: 'swarm',
          isBoss: false,
          hp: 2,
          speed: def.speed * 1.25,
          xp: 1,
          scale: 0.7,
          radius: Math.round(def.radius * 0.7),
        },
        enemy.x + Math.cos(angle) * 20,
        enemy.y + Math.sin(angle) * 20,
        1,
        1
      );
      this.enemies.push(child);
    }
  }

  private updateWeapons(dt: number): void {
    const ctx = {
      playerX: this.player.x,
      playerY: this.player.y,
      enemies: this.enemies,
      damageMultiplier: this.damageMultiplier,
      effects: this.effects,
      spawnProjectile: (opts: Parameters<typeof this.spawnProjectile>[0]) =>
        this.spawnProjectile(opts),
    };
    this.weapons.update(dt, ctx);
    this.weapons.updateContinuous(dt, ctx);

    // Постоянные эффекты наносят урон мимо снарядов.
    const hits = this.effects.update(dt, this.player.x, this.player.y, this.enemies);
    for (const hit of hits) {
      const enemy = this.enemies[hit.enemyIndex];
      if (!enemy || enemy.isDead) continue;
      this.damageDealt += hit.damage;
      const dead = enemy.takeDamage(hit.damage);
      if (dead) {
        this.onEnemyKilled(enemy);
        enemy.destroy();
        this.enemies.splice(hit.enemyIndex, 1);
      }
    }
  }

  private spawnProjectile(opts: {
    x: number;
    y: number;
    sprite: string;
    kind: 'linear' | 'homing' | 'orbit' | 'arc' | 'beam' | 'zone' | 'splash';
    damage: number;
    speed: number;
    radius: number;
    pierce: number;
    lifetime: number;
    dx?: number;
    dy?: number;
    arcHalfAngle?: number;
  }): Projectile {
    const p = new Projectile(this, opts);
    this.projectiles.push(p);
    return p;
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];

      if (p.kind === 'homing') {
        // Ищем ближайшего врага и ведём к нему.
        const candidates = this.grid.query(p.x, p.y, 400);
        let best: Enemy | undefined;
        let bestDist = Infinity;
        for (const e of candidates) {
          if (e.isDead) continue;
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < bestDist) {
            bestDist = d;
            best = e;
          }
        }
        if (best) p.steer(best.x, best.y, 0.08);
      }

      p.update(dt);

      // Попадания.
      const candidates = this.grid.query(p.x, p.y, p.radius + 60);
      for (const enemy of candidates) {
        if (enemy.isDead || p.hitEnemies.includes(enemy.state.uid)) continue;
        if (!p.hits(enemy.x, enemy.y, enemy.state.def.radius)) continue;

        p.hitEnemies.push(enemy.state.uid);
        this.damageDealt += p.damage;
        // Первое попадание снаряда считаем «уроном по одной цели»:
        // дальше снаряд идёт насквозь и бьёт уже вторую, третью.
        if (p.hitEnemies.length === 1) this.damageToPrimary += p.damage;
        const dead = enemy.takeDamage(p.damage);
        if (dead) {
          this.onEnemyKilled(enemy);
          enemy.destroy();
          const idx = this.enemies.indexOf(enemy);
          if (idx >= 0) this.enemies.splice(idx, 1);
        }

        if (p.pierce <= 0) {
          p.alive = false;
          break;
        }
        p.pierce -= 1;
      }

      if (!p.alive || p.expired) {
        p.destroy();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateOrbs(dt: number): void {
    const magnetRange = PLAYER.magnetRange * this.stats.magnetMultiplier;
    const pickupRange = PLAYER.pickupRange * this.stats.pickupMultiplier;

    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const orb = this.orbs[i];
      orb.update(dt, this.player.x, this.player.y, magnetRange);

      const dist = Math.hypot(orb.x - this.player.x, orb.y - this.player.y);
      if (dist < pickupRange) {
        const leveled = this.upgrades.addXp(orb.value);
        this.orbsCollected += 1;
        orb.destroy();
        this.orbs.splice(i, 1);
        if (leveled) this.showLevelUp();
        continue;
      }

      // Зачётки не висят вечно.
      if (orb.age > 30000) {
        orb.destroy();
        this.orbs.splice(i, 1);
      }
    }
  }

  private damagePlayer(amount: number): void {
    // Пока идёт неуязвимость — урон не проходит.
    if (this.elapsedMs < this.invulnerableUntil) return;

    const real = Math.max(0, amount - this.stats.armor);
    if (real <= 0) return;

    this.hp = Math.max(0, this.hp - real);
    this.invulnerableUntil = this.elapsedMs + PLAYER.invincibilityMs;
    this.hurtFlash = 220;

    if (this.hp <= 0) this.onPlayerDead();
  }

  private healPlayer(amount: number): void {
    this.hp = Math.min(this.stats.maxHp, this.hp + amount);
  }

  private onPlayerDead(): void {
    this.scene.start('GameOver', {
      kills: this.kills,
      level: this.upgrades.level,
      time: this.elapsedMs,
    });
  }

  private showLevelUp(): void {
    const options = this.upgrades.rollOptions(3);
    this.scene.pause();
    this.scene.launch('LevelUp', {
      options,
      level: this.upgrades.level,
      onChoose: (option: UpgradeOption) => {
        this.upgrades.apply(option);
        this.recalcStats();
      },
    });
  }

  private recalcStats(): void {
    const s = this.upgrades.stats({
      maxHp: PLAYER.maxHp,
      speed: PLAYER.speed,
      pickupRange: PLAYER.pickupRange,
      magnetRange: PLAYER.magnetRange,
    });
    // Прирост максимума HP сразу добавляет столько же здоровья.
    const hpGain = Math.max(0, s.maxHp - this.stats.maxHp);
    this.stats = {
      maxHp: s.maxHp,
      speedMultiplier: s.speedMultiplier,
      pickupMultiplier: s.pickupMultiplier,
      magnetMultiplier: s.magnetMultiplier,
      armor: s.armor,
      regenPerSecond: s.regenPerSecond,
    };
    this.damageMultiplier = s.damageMultiplier;
    this.hp = Math.min(this.hp + hpGain, s.maxHp);
  }

  /**
   * Проверяет, не истёк ли срок на босса.
   *
   * Босс появляется каждые 5 минут и должен быть убит за следующие
   * 5 минут. Последний босс (на 15-й минуте) должен умереть до 20-й —
   * иначе забег проигран, а не закончен победой.
   *
   * Возвращает true, если игрок проиграл.
   */
  private checkBossDeadline(): boolean {
    for (const [bossId, spawnedAt] of this.activeBosses) {
      if (this.elapsedMs - spawnedAt < RUN.bossDeadlineMs) continue;
      // Время вышло, а босс жив.
      this.activeBosses.delete(bossId);
      this.onBossOverrun(bossId);
      return true;
    }
    return false;
  }

  /** Босс не убит в срок — забег проигран. */
  private onBossOverrun(bossId: string): void {
    const name = BOSS_NAMES[bossId] ?? 'Босс';
    this.scene.start('GameOver', {
      kills: this.kills,
      level: this.upgrades.level,
      time: this.elapsedMs,
      victory: false,
      reason: `${name} не убит в срок.\nС 15-й по 20-ю минуту босса\nубить не успели — забег сорван.`,
    });
  }

  /**
   * Конец забега: 20 минут выдержаны, все боссы убиты — победа.
   */
  private onRunComplete(): void {
    this.scene.start('GameOver', {
      kills: this.kills,
      level: this.upgrades.level,
      time: this.elapsedMs,
      victory: true,
      reason: 'Рассвет. Соломон дотянул до утра\nи сдал сессию.',
    });
  }

  /** Полная длительность забега в мс. */
  private get runDurationMs(): number {
    return (isMobile() ? RUN.durationMinutesMobile : RUN.durationMinutes) * 60 * 1000;
  }

  private updateHud(): void {
    const { width } = this.scale;
    const total =
      (isMobile() ? RUN.durationMinutesMobile : RUN.durationMinutes) * 60 * 1000;
    const left = Math.max(0, total - this.elapsedMs);
    const mm = Math.floor(left / 60000);
    const ss = Math.floor((left % 60000) / 1000);

    // Полоса опыта.
    const barW = width - 24;
    this.xpBar.width = barW * this.upgrades.levelProgress();
    this.xpBar.x = width / 2 - barW / 2;

    // Полоса здоровья.
    this.hpBar.width = 220 * (this.hp / Math.max(1, this.stats.maxHp));
    this.hpBar.x = width / 2 - 110;

    // Ближайший дедлайн босса — сколько осталось его убить.
    let bossLine = '';
    let soonest = Infinity;
    for (const spawnedAt of this.activeBosses.values()) {
      const left = RUN.bossDeadlineMs - (this.elapsedMs - spawnedAt);
      if (left < soonest) soonest = left;
    }
    if (soonest < Infinity) {
      const bs = Math.max(0, Math.ceil(soonest / 1000));
      const bm = Math.floor(bs / 60);
      bossLine = `Босс: ${bm}:${(bs % 60).toString().padStart(2, '0')}\n`;
    }

    this.hudText.setText(
      `До утра: ${mm}:${ss.toString().padStart(2, '0')}\n` +
        bossLine +
        `Ур. ${this.upgrades.level}  ·  Убито: ${this.kills}\n` +
        `HP: ${Math.ceil(this.hp)}/${this.stats.maxHp}\n` +
        `Позиция: ${Math.round(this.player.x)}, ${Math.round(this.player.y)}\n` +
        `ESC — выход в меню`
    );
  }
}
