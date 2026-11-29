/**
 * Лут, восстанавливающий здоровье.
 *
 * Иногда из врагов выпадает яблоко, термос или банка варенья. Игрок
 * подбирает предмет, проходя рядом, и тот восстанавливает часть
 * здоровья. Подбирается сам, без нажатия — как зачётка опыта.
 */
import Phaser from 'phaser';

/** Значок предмета: какой спрайт рисовать. */
export type HealSprite = 'pickup-apple' | 'pickup-thermos' | 'pickup-jam';

export class HealPickup {
  readonly sprite: Phaser.GameObjects.Image;

  /** Сколько здоровья восстанавливает. */
  readonly heal: number;

  /** Подобран ли. */
  alive = true;

  /** Возраст в мс — по нему предмет исчезает. */
  age = 0;

  private bobPhase: number;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    heal: number,
    spriteKey: HealSprite = 'pickup-apple'
  ) {
    this.heal = heal;
    this.sprite = scene.add.image(x, y, spriteKey);
    this.sprite.setDepth(5);
    // Предмет чуть больше зачётки, чтобы его было видно в толпе.
    this.sprite.setScale(1.15);
    this.bobPhase = Math.random() * Math.PI * 2;
  }

  get x(): number {
    return this.sprite.x;
  }

  get y(): number {
    return this.sprite.y;
  }

  /**
   * Покачивается и медленно дрейфует к игроку.
   *
   * Притягивается сразу: подбирать специально не нужно — достаточно
   * подойти. Иначе в толпе из двухсот врагов лут невозможно найти.
   */
  update(dt: number, targetX: number, targetY: number): void {
    this.age += dt;

    const dx = targetX - this.sprite.x;
    const dy = targetY - this.sprite.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 0) {
      // Чем ближе игрок, тем быстрее лут тянется к нему.
      const pull = 90 + (1 - Math.min(dist, 300) / 300) * 260;
      this.sprite.x += (dx / dist) * pull * (dt / 1000);
      this.sprite.y += (dy / dist) * pull * (dt / 1000);
    }

    this.bobPhase += dt / 260;
    this.sprite.y += Math.sin(this.bobPhase) * 0.12;
  }

  destroy(): void {
    this.sprite.destroy();
  }
}
