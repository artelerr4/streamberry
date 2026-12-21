import React from 'react';

/**
 * iOS Liquid Glass (Light Theme, Vivid, Smooth): a luminous pearl canvas with
 * soft drifting silver-sky, sapphire and pearlescent light, and glass-wave
 * strips with a bright specular edge. Built from plain layers that only move
 * with CSS transforms, so the compositor animates them without repainting and
 * scrolling never waits on the background. Holds still when reduced motion is
 * asked for.
 */
export function LiquidGlassLight() {
  return (
    <div
      aria-hidden
      data-ui="liquid-glass-light"
      className="liquid-glass-light pointer-events-none fixed inset-0 -z-10"
    >
      <span className="lg-blob lg-blob-sky" />
      <span className="lg-blob lg-blob-sapphire" />
      <span className="lg-blob lg-blob-pearl" />
      <span className="lg-wave lg-wave-a" />
      <span className="lg-wave lg-wave-b" />
      <span className="lg-wave lg-wave-c" />
    </div>
  );
}
