import { airingAt, endOf, startOf } from './live-tv';
import type { BaseItemDto } from '@/lib/jellyfin/types';

/** Lower case, without accents, so "Télé" matches "tele". */
const fold = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

export const searchWords = (query: string) =>
  fold(query).split(/\s+/).filter(Boolean);

/** The programme on now and the one after it. */
function nowAndNext(
  channel: BaseItemDto,
  programmes: BaseItemDto[] | undefined,
  now: number
) {
  const list = programmes?.length
    ? programmes
    : channel.CurrentProgram
      ? [channel.CurrentProgram]
      : [];
  const current =
    airingAt(list, now) ??
    (channel.CurrentProgram
      ? airingAt([channel.CurrentProgram], now)
      : undefined);
  const next = list.find(
    (p) => p !== current && startOf(p) >= (current ? endOf(current) : now)
  );
  return [current, next] as const;
}

/**
 * Whether a channel answers every word of the query, by its name, number,
 * groups, or the titles of what is on now and next.
 */
export function channelMatches(
  channel: BaseItemDto,
  words: string[],
  programmes: BaseItemDto[] | undefined,
  now: number,
  groupName?: string
): boolean {
  if (!words.length) return true;
  const [current, next] = nowAndNext(channel, programmes, now);
  const haystack = fold(
    [
      channel.Name,
      channel.OriginalTitle,
      channel.ChannelNumber,
      ...(channel.Genres ?? []),
      groupName,
      current?.Name,
      next?.Name,
    ]
      .filter(Boolean)
      .join('\n')
  );
  return words.every((word) => haystack.includes(word));
}
