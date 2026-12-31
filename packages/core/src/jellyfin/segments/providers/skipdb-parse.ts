import type { Segment, SegmentType } from '../types.js';

interface SkipDbSegment {
  start_ms?: number | null;
  end_ms?: number | null;
  match?: string | null;
}

interface SkipDbResponse {
  segments?: {
    intro?: SkipDbSegment | null;
    recap?: SkipDbSegment | null;
    outro?: SkipDbSegment | null;
    preview?: SkipDbSegment | null;
  } | null;
}

const FIELDS: ['intro' | 'recap' | 'outro', SegmentType][] = [
  ['intro', 'Intro'],
  ['recap', 'Recap'],
  ['outro', 'Outro'],
];

/** SkipDB is for feature-length cuts; shorter files are not movies it times. */
export const SKIPDB_MIN_MOVIE_MS = 20 * 60 * 1000;
const SKIPDB_MAX_MS = { Intro: 300_000, Recap: 300_000, Outro: 900_000 };

const fits = (segment: SkipDbSegment | null | undefined) =>
  segment?.match === 'exact' || segment?.match === 'shifted';

/**
 * Movie skip times from SkipDB. Only segments whose stored length matches this
 * cut (`exact` or `shifted`) are kept. Credits stop where a mid-credits scene
 * (`preview`) starts.
 */
export function parseSkipDb(body: unknown, durationMs: number): Segment[] {
  const data = ((body ?? {}) as SkipDbResponse).segments ?? {};
  const scene = data.preview;
  const sceneStart =
    fits(scene) &&
    typeof scene?.start_ms === 'number' &&
    scene.start_ms > (data.outro?.start_ms ?? 0)
      ? scene.start_ms
      : durationMs;
  const out: Segment[] = [];
  for (const [field, type] of FIELDS) {
    const segment = data[field];
    if (!segment || !fits(segment) || typeof segment.start_ms !== 'number')
      continue;
    const startMs = Math.max(0, segment.start_ms);
    const rawEnd =
      typeof segment.end_ms === 'number'
        ? segment.end_ms
        : type === 'Outro'
          ? durationMs
          : 0;
    const endMs = Math.min(
      rawEnd,
      durationMs,
      type === 'Outro' ? sceneStart : durationMs
    );
    const length = endMs - startMs;
    if (length < 5_000 || length > SKIPDB_MAX_MS[type]) continue;
    if (type === 'Outro' && startMs < durationMs / 2) continue;
    out.push({ type, startMs, endMs, provider: 'skipdb' });
  }
  return out;
}
