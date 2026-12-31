import type { Segment, SegmentType } from '../types.js';

interface IntroHaterSegment {
  start?: number | null;
  end?: number | null;
  label?: string | null;
  votes?: number | null;
}

const TYPES: Record<string, SegmentType> = {
  intro: 'Intro',
  op: 'Intro',
  recap: 'Recap',
  outro: 'Outro',
  credits: 'Outro',
  ed: 'Outro',
};

const MAX_MS: Record<SegmentType, number> = {
  Intro: 180_000,
  Recap: 300_000,
  Outro: 900_000,
};

/**
 * Community skip times from IntroHater. Intros of exactly 90 seconds are left
 * out: they are mostly a default length.
 */
export function parseIntroHater(body: unknown): Segment[] {
  if (!Array.isArray(body)) return [];
  const out: Segment[] = [];
  for (const raw of body as (IntroHaterSegment | null)[]) {
    const type = TYPES[String(raw?.label ?? '').toLowerCase()];
    if (
      !raw ||
      !type ||
      typeof raw.start !== 'number' ||
      typeof raw.end !== 'number'
    )
      continue;
    const startMs = Math.round(raw.start * 1000);
    const endMs = Math.round(raw.end * 1000);
    const length = endMs - startMs;
    if (startMs < 0 || length < 3_000 || length > MAX_MS[type]) continue;
    if (type === 'Intro' && length === 90_000) continue;
    if ((raw.votes ?? 0) < 0) continue;
    out.push({ type, startMs, endMs, provider: 'introhater' });
  }
  return out;
}
