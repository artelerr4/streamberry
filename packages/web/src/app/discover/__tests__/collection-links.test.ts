import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const home = readFileSync(
  path.resolve(import.meta.dirname, '../../home/page.tsx'),
  'utf8'
);
const phone = readFileSync(
  path.resolve(import.meta.dirname, '../_components/phone.tsx'),
  'utf8'
);
const stage = readFileSync(
  path.resolve(import.meta.dirname, '../_components/stage.tsx'),
  'utf8'
);

describe('collection row links', () => {
  it('sends Home and Discover collection rows to that catalog grid', () => {
    expect(home).toContain('link={catalogBrowsePath(view, { phone })}');
    expect(home).not.toContain('link={to.discover(view.Id!)}');
    expect(phone).toContain('catalogBrowsePath(view, { phone: true })');
    expect(phone).toContain('data-ui="discover-collection-rows"');
    expect(phone).toContain('needsGenre(view)');
  });

  it('keeps the phone Discover landing only when the browse grid is closed', () => {
    expect(stage).toContain('if (phone && !grid)');
  });

  it('opens a Home collection card on the collection item, not Discover', () => {
    const itemsRow = readFileSync(
      path.resolve(import.meta.dirname, '../../../components/media/items-row.tsx'),
      'utf8'
    );
    expect(itemsRow).toContain('href={href(itemPath(item))}');
    expect(itemsRow).not.toContain('to.discover');
  });
});
