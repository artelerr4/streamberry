import { describe, expect, it } from 'vitest';
import {
  focusFirstSettingHit,
  hasWords,
  searchWords,
} from '../_components/settings-search';

describe('settings search', () => {
  it('matches every word in a setting name or help text', () => {
    const words = searchWords('Hide scores');
    expect(words).toEqual(['hide', 'scores']);
    expect(hasWords('Hide scores', words)).toBe(true);
    expect(hasWords('Poster size', words)).toBe(false);
    expect(hasWords('Hide sports scores on titles', words)).toBe(true);
  });

  it('ignores case and accents', () => {
    expect(hasWords('Téléchargements', searchWords('telechargements'))).toBe(
      true
    );
  });

  it('focuses the first visible matching setting', () => {
    document.body.innerHTML = `
      <div inert><div data-ui="settings-card-item"><button id="old">Old</button></div></div>
      <div data-ui="settings-card-item" hidden><button>Hidden</button></div>
      <div data-ui="settings-card-item"></div>
      <div data-ui="settings-card-item"><input type="file" /><button id="hit">Poster size</button></div>
    `;
    expect(focusFirstSettingHit(document)).toBe(true);
    expect(document.activeElement?.id).toBe('hit');
  });
});
