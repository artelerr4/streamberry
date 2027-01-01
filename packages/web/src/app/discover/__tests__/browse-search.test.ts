import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(
  path.resolve(import.meta.dirname, '../page.tsx'),
  'utf8'
);

describe('Discover See All browse search', () => {
  it('keeps the phone browse grid when type, genre, or catalog filters change', () => {
    expect(page).toContain(
      'const kept = { filter: filterParam, sort: sortParam, grid }'
    );
    expect(page).toMatch(/filter: filterParam,\s*sort: sortParam,\s*grid,/);
    expect(page).toMatch(/grid,\s*\n\s*\.\.\.\(id === viewId && kept\)/);
    expect(page).toContain('...kept,');
  });

  it('replaces phone See All filter history and leaves desktop Discover pushes alone', () => {
    expect(page).toContain(
      'const browseNav = grid && phoneBrowse ? { replace: true } : undefined'
    );
    const genreNav = page.slice(page.indexOf('onChange={(genreName)'));
    expect(genreNav).toContain('browseNav');
    expect(page).toContain('browseNav');
  });
});
