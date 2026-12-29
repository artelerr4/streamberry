type DiscoverNav = (e: KeyboardEvent) => boolean;

let handler: DiscoverNav | null = null;

/** Discover takes D-pad keys the page's own spatial search would miss. */
export function setDiscoverNav(next: DiscoverNav | null): void {
  handler = next;
}

export function runDiscoverNav(e: KeyboardEvent): boolean {
  return handler?.(e) ?? false;
}
