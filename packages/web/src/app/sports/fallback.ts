/** Keep a cached Sports guide when a later refetch fails. */
export function sportsUsesChannelFallback(prepared: {
  isError: boolean;
  data?: unknown;
}) {
  return prepared.isError && !prepared.data;
}

/** Channel pages are ready once the first load finishes, even if the lineup is empty. */
export function sportsFallbackChannelsReady(all: {
  isError: boolean;
  isPending: boolean;
  isLoading: boolean;
}) {
  return all.isError || (!all.isPending && !all.isLoading);
}

/** A failed channel refresh still leaves the lineup that already loaded. */
export function sportsChannelsUnavailable(all: {
  isError: boolean;
  channels: readonly unknown[];
}) {
  return all.isError && all.channels.length === 0;
}

/** A failed refetch keeps a game that already loaded. */
export function sportsGameUnavailable(
  prepared: { isError: boolean; isFetched: boolean },
  programme: unknown
) {
  return !programme && (prepared.isError || prepared.isFetched);
}
