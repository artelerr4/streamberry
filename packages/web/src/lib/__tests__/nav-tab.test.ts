import { describe, expect, it } from 'vitest';
import {
  defaultTabFor,
  isOverlayPath,
  resolveNavTab,
  tabRoot,
} from '../nav-tab';

describe('nav tab origin', () => {
  it('keeps Home highlighted when a collection catalog is opened from Home', () => {
    expect(
      resolveNavTab({
        pathname: '/discover/streaming',
        previousTab: 'home',
      })
    ).toBe('home');
  });

  it('keeps Discover highlighted when a catalog is opened from Discover', () => {
    expect(
      resolveNavTab({
        pathname: '/discover/streaming',
        previousTab: 'discover',
      })
    ).toBe('discover');
  });

  it('keeps the origin tab on a collection or item page', () => {
    expect(
      resolveNavTab({ pathname: '/item/hulu', previousTab: 'home' })
    ).toBe('home');
    expect(
      resolveNavTab({ pathname: '/item/hulu', previousTab: 'discover' })
    ).toBe('discover');
  });

  it('defaults a catalog deep link to Discover and a title deep link to Home', () => {
    expect(defaultTabFor('/discover/streaming')).toBe('discover');
    expect(defaultTabFor('/item/hulu')).toBe('home');
    expect(
      resolveNavTab({ pathname: '/discover/streaming', previousTab: null })
    ).toBe('discover');
    expect(resolveNavTab({ pathname: '/item/hulu', previousTab: null })).toBe(
      'home'
    );
  });

  it('treats Discover landing as the Discover tab and Home as Home', () => {
    expect(tabRoot('/')).toBe('home');
    expect(tabRoot('/discover')).toBe('discover');
    expect(tabRoot('/discover/streaming')).toBeNull();
    expect(isOverlayPath('/discover/streaming')).toBe(true);
    expect(isOverlayPath('/item/hulu')).toBe(true);
    expect(
      resolveNavTab({ pathname: '/discover', previousTab: 'home' })
    ).toBe('discover');
    expect(resolveNavTab({ pathname: '/', previousTab: 'discover' })).toBe(
      'home'
    );
  });
});
