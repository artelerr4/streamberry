/* eslint-disable lingui/no-unlocalized-strings -- unit test names */
import { describe, expect, it } from 'vitest';
import { dockedFrameHidden } from '../dock';

describe('dockedFrameHidden', () => {
  it('hides the framed video until the preview picture is up', () => {
    expect(dockedFrameHidden(false, false)).toBe(true);
  });

  it('shows the framed video once the preview is playing and uncovered', () => {
    expect(dockedFrameHidden(true, false)).toBe(false);
  });

  it('hides the framed video while a dialog or menu covers the preview', () => {
    expect(dockedFrameHidden(true, true)).toBe(true);
    expect(dockedFrameHidden(false, true)).toBe(true);
  });
});
