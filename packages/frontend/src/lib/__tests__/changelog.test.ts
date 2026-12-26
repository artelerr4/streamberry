import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DOCS_CHANGELOG_URL,
  docsEntryUrl,
  fetchDocsChangelog,
} from '../changelog';

describe('docs changelog', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads written entries from this server', async () => {
    const entries = [
      {
        version: '2.39.0',
        title: 'A new AIOStreams engine and a community site',
        description: 'A new engine',
        date: '2026-12-09',
        url: '/changelog/v2.39',
      },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => entries,
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchDocsChangelog()).resolves.toEqual(entries);
    expect(fetchMock).toHaveBeenCalledWith('/api/changelog.json');
  });

  it('falls back to the public changelog when no docs host is configured', () => {
    expect(
      docsEntryUrl({
        version: '2.39.0',
        title: 'A new AIOStreams engine and a community site',
        description: null,
        date: '2026-12-09',
        url: '/changelog/v2.39',
      })
    ).toBe(DOCS_CHANGELOG_URL);
  });
});
