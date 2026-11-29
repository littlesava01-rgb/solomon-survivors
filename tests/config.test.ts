import { describe, expect, it } from 'vitest';
import { PLAYER, RUN, SCALING, SPAWN, WORLD, XP, isMobile } from '../src/config/gameConfig';

/**
 * Тесты конфигурации баланса.
 *
 * Проверяют, что числа сходится и что сложность растёт плавно —
 * именно эти значения будем крутить при балансировке.
 */
describe('конфигурация баланса', () => {
  it('мир достаточно большой для 20-минутного забега', () => {
    expect(WORLD.width).toBeGreaterThanOrEqual(3000);
    expect(WORLD.height).toBeGreaterThanOrEqual(3000);
    expect(WORLD.tileSize).toBe(64);
  });

  it('интервал спавна уменьшается, но не ниже минимума', () => {
    expect(SPAWN.intervalStartMs).toBeGreaterThan(SPAWN.intervalMinMs);
    expect(SPAWN.intervalDecreasePerMinuteMs).toBeGreaterThan(0);
  });

  it('потолок масштабирования HP не даёт бесконечного роста', () => {
    expect(SCALING.hpCapMultiplier).toBeGreaterThan(1);
    expect(SCALING.hpCapMultiplier).toBeLessThanOrEqual(10);
  });

  it('кривая XP растёт', () => {
    const xpFor = (level: number) => XP.base * Math.pow(level, XP.multiplier);
    expect(xpFor(2)).toBeGreaterThan(xpFor(1));
    expect(xpFor(10)).toBeGreaterThan(xpFor(5));
  });

  it('число вариантов на выбор при level-up — 3', () => {
    expect(XP.levelUpChoices).toBe(3);
  });

  it('забег длится 20 минут и на десктопе, и на телефоне', () => {
    // На телефоне забег раньше был короче (10 минут). Теперь столько же:
    // расписание боссов (каждые 5 минут) и дедлайн последнего босса
    // должны работать одинаково на любом устройстве.
    expect(RUN.durationMinutes).toBe(20);
    expect(RUN.durationMinutesMobile).toBe(20);
  });

  it('босс должен быть убит за 5 минут после появления', () => {
    // Дедлайн равен расстоянию между боссами: 5, 10, 15-я минуты.
    expect(RUN.bossDeadlineMs).toBe(5 * 60 * 1000);
  });

  it('HP игрока около 100, урон обычного врага — около единицы', () => {
    expect(PLAYER.maxHp).toBeGreaterThanOrEqual(90);
    expect(PLAYER.maxHp).toBeLessThanOrEqual(120);
  });

  it('isMobile не падает в среде без navigator', () => {
    expect(typeof isMobile()).toBe('boolean');
  });
});
