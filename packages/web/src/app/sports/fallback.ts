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
