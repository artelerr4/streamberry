import React from 'react';
import { createLive, useLive } from '@/lib/live-value';
import { usePageShown } from '@/lib/page-shown';

/** A place in a page the mini player draws its video into, in place of its card. */
const dock = createLive<HTMLElement | null>(null);

export const useDock = () => useLive(dock);

const videoShown = createLive(false);

export const useDockedVideoShown = () => useLive(videoShown);

export const setDockedVideoShown = (shown: boolean) => videoShown.set(shown);

/**
 * Apps hide framed video while it loads, fails, or something covers the
 * preview. Android and iOS only cut a hole through the page when the frame is
 * not hidden, so a preview that stays hidden never shows its picture.
 */
export const dockedFrameHidden = (shown: boolean, covered: boolean) =>
  !shown || covered;

/** For the element a page shows a preview in, while it is mounted and its page shown. */
export function useDockRef(): React.RefCallback<HTMLElement> {
  const shown = usePageShown();
  return React.useCallback(
    (el: HTMLElement | null) => {
      if (el && shown) {
        dock.set(el);
        return () => {
          if (dock.get() === el) dock.set(null);
        };
      }
    },
    [shown]
  );
}
