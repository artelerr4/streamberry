import { describe, expect, it } from 'vitest';
import {
  deckCancelCommit,
  deckCommit,
  deckDragTransform,
  deckExitTransform,
  deckPaintAllowed,
  deckVelocity,
} from '../deck';

describe('phone Discover card deck', () => {
  it('turns on a long drag or a flick, and ignores a tap', () => {
    expect(deckCommit(4, 0.1, 300)).toBe(0);
    expect(deckCommit(-80, 0, 300)).toBe(1);
    expect(deckCommit(80, 0, 300)).toBe(-1);
    expect(deckCommit(-20, -0.8, 300)).toBe(1);
    expect(deckCommit(20, 0.8, 300)).toBe(-1);
    expect(deckCommit(-20, 0.8, 300)).toBe(0);
    expect(deckCommit(20, -0.8, 300)).toBe(0);
  });

  it('ignores a cancelled scroll and still commits a sideways swipe', () => {
    expect(deckCancelCommit(-80, 90, 300)).toBe(0);
    expect(deckCancelCommit(-80, 10, 300)).toBe(1);
    expect(deckCancelCommit(80, -12, 300)).toBe(-1);
  });

  it('exits in the same direction as the swipe', () => {
    expect(deckDragTransform(-40)).toContain('translate(-40px');
    expect(deckDragTransform(-40)).not.toContain('translate3d');
    expect(deckExitTransform(-40)).toContain('translate(-120%');
    expect(deckExitTransform(40)).toContain('translate(120%');
    expect(deckExitTransform(-40)).toContain('rotate(-14deg)');
    expect(deckExitTransform(-40)).toContain('scale(1)');
    expect(deckDragTransform(-40)).toContain('scale(1)');
  });

  it('ignores a stale drag frame after release or fly', () => {
    expect(deckPaintAllowed(false, true)).toBe(true);
    expect(deckPaintAllowed(true, false)).toBe(false);
    expect(deckPaintAllowed(false, false)).toBe(false);
    let x = -48;
    const paint = (dx: number, flying: boolean, dragging: boolean) => {
      if (!deckPaintAllowed(flying, dragging)) return;
      x = dx;
    };
    paint(-120, true, false);
    expect(x).toBe(-48);
    paint(0, false, false);
    expect(x).toBe(-48);
  });

  it('reads flick velocity from recent moves, not only the last delta', () => {
    const samples = [
      { x: 200, t: 0 },
      { x: 160, t: 40 },
      { x: 120, t: 80 },
    ];
    expect(deckVelocity(samples, 118, 84)).toBeLessThan(-0.5);
    expect(deckVelocity([{ x: 10, t: 0 }], 12, 40)).toBeCloseTo(0.05);
  });
});
