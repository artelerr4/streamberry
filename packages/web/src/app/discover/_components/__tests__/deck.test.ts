import { describe, expect, it } from 'vitest';
import {
  deckCancelCommit,
  deckCommit,
  deckDragTransform,
  deckFlyTransform,
} from '../deck';

describe('phone Discover card deck', () => {
  it('turns on a long drag or a flick, and ignores a tap', () => {
    expect(deckCommit(4, 0.1, 300)).toBe(0);
    expect(deckCommit(-80, 0, 300)).toBe(1);
    expect(deckCommit(80, 0, 300)).toBe(-1);
    expect(deckCommit(-20, -0.8, 300)).toBe(1);
    expect(deckCommit(20, 0.8, 300)).toBe(-1);
  });

  it('ignores a cancelled scroll and still commits a sideways swipe', () => {
    expect(deckCancelCommit(-80, 90, 300)).toBe(0);
    expect(deckCancelCommit(-80, 10, 300)).toBe(1);
    expect(deckCancelCommit(80, -12, 300)).toBe(-1);
  });

  it('moves cards with transform only', () => {
    expect(deckDragTransform(-40)).toContain('translate3d(-40px');
    expect(deckFlyTransform(1)).toContain('translate3d(120%');
    expect(deckFlyTransform(-1)).toContain('rotate(-14deg)');
  });
});
