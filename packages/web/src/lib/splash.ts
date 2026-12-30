import React from 'react';
import { STARTUP_LIMIT_MS } from './startup';

/** Outlasts index.html's exit animations. */
const EXIT_MS = 750;
const FILL_LIMIT_MS = 4000;
const CHECK_MS = 100;

type SplashApi = {
  play: boolean;
  ready: () => void;
  dismiss: (force?: boolean) => void;
  skip: () => boolean;
};

function splashApi(): SplashApi | undefined {
  return (window as Window & { thiatroSplash?: SplashApi }).thiatroSplash;
}

function splashPlaying(): boolean {
  const splash = document.getElementById('splash');
  return (
    !!splash &&
    splash.dataset.play !== undefined &&
    splash.dataset.ending === undefined
  );
}

export function endSplash(): void {
  const api = splashApi();
  if (api?.play) {
    api.dismiss(true);
    return;
  }
  const splash = document.getElementById('splash');
  if (!splash || splash.dataset.ending !== undefined) return;
  splash.dataset.ending = '';
  const root = document.getElementById('root');
  if (root) root.dataset.arriving = '';
  setTimeout(() => {
    splash.remove();
    if (root) delete root.dataset.arriving;
  }, EXIT_MS);
}

/** Drops the startup animation. True when the press was spent on the skip. */
export function skipStartup(): boolean {
  const api = splashApi();
  if (api?.play) return api.skip();
  return splashPlaying() ? (endSplash(), true) : false;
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

function whenFilled(rendered: (() => boolean) | undefined, done: () => void) {
  if (!rendered) {
    done();
    return;
  }
  const limit = performance.now() + FILL_LIMIT_MS;
  const check = () => {
    if (performance.now() >= limit) return;
    if (!rendered() || loadingOnScreen())
      return void setTimeout(check, CHECK_MS);
    const shown = [...document.querySelectorAll('img')].filter(onScreen);
    void Promise.all(
      shown.map((image) => image.decode().catch(() => undefined))
    ).then(done);
  };
  check();
}

function endWhenFilled(rendered: () => boolean): void {
  setTimeout(endSplash, FILL_LIMIT_MS);
  whenFilled(rendered, endSplash);
}

/** `rendered` holds the splash until it passes and nothing on screen is still loading. */
export function SplashEnd({ rendered }: { rendered?: () => boolean }): null {
  React.useEffect(() => {
    const splash = document.getElementById('splash');
    if (splash?.dataset.play !== undefined) {
      whenFilled(rendered, () => splashApi()?.ready());
      // Counted from here, so a slow script load cannot cut the animation short.
      const timer = window.setTimeout(
        () => splashApi()?.dismiss(true),
        STARTUP_LIMIT_MS
      );
      return () => window.clearTimeout(timer);
    }
    if (rendered) endWhenFilled(rendered);
    else endSplash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
