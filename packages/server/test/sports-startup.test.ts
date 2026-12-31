import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.NODE_ENV ??= 'test';
  process.env.SECRET_KEY ??= '0'.repeat(64);
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.LOG_LEVEL ??= 'error';
  process.env.DATABASE_URI ??= `sqlite:///tmp/streamberry-sports-startup-${process.pid}.sqlite`;
});

const { waitForSportsStartup } =
  await import('../src/routes/jellyfin/sports-guide.js');

describe('Sports startup wait', () => {
  it('returns as soon as the prepare finishes', async () => {
    const started = Date.now();
    await expect(waitForSportsStartup(Promise.resolve(), 200)).resolves.toBe(
      'done'
    );
    expect(Date.now() - started).toBeLessThan(150);
  });

  it('stops waiting when the prepare is still running', async () => {
    let finished = false;
    const work = new Promise<void>((resolve) => {
      setTimeout(() => {
        finished = true;
        resolve();
      }, 250);
    });
    const started = Date.now();
    await expect(waitForSportsStartup(work, 40)).resolves.toBe('timeout');
    expect(Date.now() - started).toBeLessThan(200);
    expect(finished).toBe(false);
    await work;
    expect(finished).toBe(true);
  });
});
