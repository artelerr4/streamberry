import { Request, Response } from 'express';
import { loadChangelogEntries } from '../changelog.js';

/** Same-origin written changelog for the configurator's What's New. */
export function changelogJson(_req: Request, res: Response): void {
  const entries = loadChangelogEntries();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Cache-Control',
    'public, max-age=600, stale-while-revalidate=86400'
  );
  res.json(entries);
}
