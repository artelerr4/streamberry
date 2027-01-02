/** True while Select, Enter or Space is activating the focused control. */
let selecting = false;

export const navSelecting = () => selecting;

export function withNavSelect<T>(run: () => T): T {
  selecting = true;
  try {
    return run();
  } finally {
    selecting = false;
  }
}

if (typeof document !== 'undefined') {
  const arm = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'GamepadA')
      selecting = true;
  };
  const disarm = () => {
    selecting = false;
  };
  // Space activates a button on keyup, after this capture listener. Clear the
  // flag on the next turn so that click still counts as Select.
  const disarmSoon = () => {
    setTimeout(disarm, 0);
  };
  document.addEventListener('keydown', arm, true);
  document.addEventListener('keyup', disarmSoon, true);
  document.addEventListener('pointerdown', disarm, true);
}
