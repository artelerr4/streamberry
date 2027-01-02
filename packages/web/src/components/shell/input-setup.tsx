import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { AnyRouter } from '@tanstack/react-router';
import { Button } from '@aiostreams/ui/button';
import { Modal } from '@aiostreams/ui/modal';
import { tvLayout } from '@/lib/device';
import { currentHost } from '@/lib/hosts';
import {
  actionText,
  activate,
  backOut,
  dialogOpen,
  focusNavToward,
  groupActions,
  groupLabel,
  isTextField,
  focusOn,
  keysOf,
  markOrigins,
  move,
  moveTo,
  navigationBack,
  onAction,
  openMenu,
  pageTop,
  regainFocus,
  returnFocus,
  scrollStep,
  startGamepads,
  startInput,
  startSubmitButtons,
  type ActionGroup,
  type Direction,
} from '@/lib/input';
import { coalesceTvMoves, queueTvMove } from '@/lib/input/coalesce';
import { moveBy } from '@/lib/input/focus';
import { navigate, to } from '@/lib/paths';
import { settings, useSetting } from '@/lib/settings';
import { KeyCaps } from '@/components/key-caps';

interface History {
  canGoBack(): boolean;
  back(): void;
}

/** Back where no page takes it: out of a navigation a move led into, then a nested page (so a TV returns to the card it left), then up to the page's top and into a TV's navigation, out of a field, out of full screen. */
function back(history: History): boolean {
  if (backOut()) return true;
  // A collection, movie or show sits on the history stack. Back has to return
  // there, where returnFocus puts the remote on the card that opened it,
  // rather than onto the TV menu.
  if (!history.canGoBack() && towardNavigation()) return true;
  const el = document.activeElement;
  if (isTextField(el)) {
    el.blur();
    return true;
  }
  const host = currentHost();
  if (host.back?.()) return true;
  if (history.canGoBack()) history.back();
  else if (currentHost().tv && !onHome()) {
    // A TV with no history left, as after the TV-layout reload, still has to
    // reach Home rather than leave, so Settings stays reachable from the menu.
    navigate(to.home, { replace: true });
  } else if (host.exit) host.exit();
  else return false;
  return true;
}

const onHome = () => (location.hash.slice(1).split('?')[0] || '/') === '/';

function towardNavigation(): boolean {
  const back = navigationBack();
  if (!back) return false;
  const top = pageTop();
  if (top) focusOn(top);
  else moveTo(back.entry, back.dir, { byBack: true });
  return true;
}

/**
 * A TV's web view moves focus by its own rules on an arrow the page leaves, so
 * a TV keeps them all, scrolling a step where nothing lies that way.
 */
function applyStep(dir: Direction, steps = 1, burst = false): boolean {
  if (steps > 1 ? moveBy(dir, steps, burst) : move(dir, burst)) return true;
  if (!currentHost().tv && !tvLayout()) return false;
  // Scroll first: a failed Down at the end of a list must not skip to the bar
  // while the page can still move.
  if ((dir === 'up' || dir === 'down') && scrollStep(dir)) return true;
  // Phone touch never uses this path. On Android TV, Left from the first
  // column still opens the side menu when TV layout is off or a rail overlaps.
  if (currentHost().tv && !dialogOpen() && focusNavToward(dir)) return true;
  return true;
}

function step(dir: Direction): boolean {
  if (coalesceTvMoves()) return queueTvMove(dir, applyStep);
  return applyStep(dir);
}

/** Keys, the wheel and gamepads, and what they do on every screen. */
export function InputSetup({ router }: { router: AnyRouter }) {
  const [help, setHelp] = React.useState(false);
  React.useEffect(() => {
    const fallback = { fallback: true };
    const { history } = router;
    const stops = [
      startInput(),
      startGamepads(),
      startSubmitButtons(),
      returnFocus(router),
      regainFocus(),
      markOrigins(router),
      onAction('nav.up', () => step('up'), fallback),
      onAction('nav.down', () => step('down'), fallback),
      onAction('nav.left', () => step('left'), fallback),
      onAction('nav.right', () => step('right'), fallback),
      onAction('nav.select', () => activate(), fallback),
      onAction('nav.menu', openMenu, fallback),
      onAction('back', () => back(history), fallback),
      onAction('help', () => setHelp(true), fallback),
    ];
    return () => stops.forEach((stop) => stop());
  }, [router]);
  return <ShortcutsHelp open={help} onOpenChange={setHelp} />;
}

const GROUPS: ActionGroup[] = [
  'general',
  'navigation',
  'player',
  'live',
  'sync',
];

function ShortcutsHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [overrides] = useSetting(settings.controls.shortcuts);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t`Keyboard shortcuts`}
      description={t`A remote's or gamepad's buttons work too.`}
      contentClass="max-w-2xl"
    >
      <div
        data-ui="shortcuts-help"
        className="-mx-1 max-h-[65vh] space-y-6 overflow-y-auto px-1"
      >
        {GROUPS.map((group) => {
          const ids = groupActions(group, currentHost());
          if (!ids.length) return null;
          return (
            <section key={group} data-name={group}>
              <h3 className="mb-1 text-sm font-semibold text-[--muted]">
                {groupLabel(group)}
              </h3>
              {ids.map((id) => {
                const { label, help, summary } = actionText(id);
                const bound = keysOf(id, overrides);
                if (!bound.length) return null;
                const keys = summary ? [summary] : bound;
                return (
                  <div
                    key={id}
                    className="flex items-center justify-between gap-4 border-b border-white/5 py-1.5 last:border-0"
                  >
                    <span className="text-sm">
                      {label}
                      {help && (
                        <span className="block text-xs text-[--muted]">
                          {help}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap justify-end gap-1.5">
                      {keys.map((key) => (
                        <KeyCaps key={key} input={key} />
                      ))}
                    </span>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      <div className="flex justify-end">
        <Button
          intent="gray-outline"
          size="sm"
          rounded
          onClick={() => {
            onOpenChange(false);
            navigate(to.settings('shortcuts'));
          }}
        >
          <Trans>Change shortcuts</Trans>
        </Button>
      </div>
    </Modal>
  );
}
