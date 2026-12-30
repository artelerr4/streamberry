import React from 'react';
import { STARTUP_LIMIT_MS } from './startup';

/** Outlasts index.html's exit animations. */
const EXIT_MS = 750;
const FILL_LIMIT_MS = 4000;
const CHECK_MS = 100;

function splashPlaying(): boolean {
  const splash = document.getElementById('splash');
  return (
    !!splash &&
    splash.dataset.play !== undefined &&
    splash.dataset.ending === undefined
  );
}

export function endSplash(): void {
  const splash = document.getElementById('splash');
  if (!splash || splash.dataset.ending !== undefined) return;
  splash.dataset.ending = '';
  splash.style.pointerEvents = 'none';
  const root = document.getElementById('root');
  if (root) root.dataset.arriving = '';
  setTimeout(() => {
    splash.remove();
    if (root) delete root.dataset.arriving;
  }, EXIT_MS);
}

/** Drops the startup animation so playback can start at once. */
export function skipStartup(): void {
  const skip = (window as Window & { thiatroSkipStartup?: () => void })
    .thiatroSkipStartup;
  if (skip) skip();
  else if (splashPlaying()) endSplash();
}

function onScreen(element: Element): boolean {
  const r = element.getBoundingClientRect();
  return (
    r.width > 0 &&
    r.bottom > 0 &&
    r.top < innerHeight &&
    r.right > 0 &&
    r.left < innerWidth
  );
}

function loadingOnScreen(): boolean {
  for (const skeleton of document.querySelectorAll('.UI-Skeleton__root'))
    if (onScreen(skeleton)) return true;
  for (const image of document.querySelectorAll('img'))
    if (!image.complete && onScreen(image)) return true;
  return false;
}

function endWhenFilled(rendered: () => boolean): void {
  const limit = performance.now() + FILL_LIMIT_MS;
  setTimeout(endSplash, FILL_LIMIT_MS);
  const check = () => {
    if (performance.now() >= limit) return;
    if (!rendered() || loadingOnScreen())
      return void setTimeout(check, CHECK_MS);
    // Loaded pictures can still be decoding.
    const shown = [...document.querySelectorAll('img')].filter(onScreen);
    void Promise.all(
      shown.map((image) => image.decode().catch(() => undefined))
    ).then(endSplash);
  };
  check();
}

/** `rendered` holds the splash until it passes and nothing on screen is still loading. */
export function SplashEnd({ rendered }: { rendered?: () => boolean }): null {
  React.useEffect(() => {
    const splash = document.getElementById('splash');
    if (splash?.dataset.play !== undefined) {
      // The animation covers the load; this only backs up its own timeout.
      const wait = Math.max(0, STARTUP_LIMIT_MS - performance.now());
      const timer = window.setTimeout(endSplash, wait);
      return () => window.clearTimeout(timer);
    }
    if (rendered) endWhenFilled(rendered);
    else endSplash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
