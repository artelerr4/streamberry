import type { ParsedStream } from '../db/schemas.js';
import FileParser from '../parser/file.js';

/** Audio languages this Thiatro server will list and play. */
const SUPPORTED_AUDIO = new Set(['English', 'Spanish', 'Latino']);

/**
 * Tags that do not name a spoken language. A Multi release is kept only when
 * English or Spanish is also marked; Multi alone is treated as untagged.
 */
const NON_SPECIFIC_LANGUAGE = new Set([
  'Multi',
  'Dual Audio',
  'Dubbed',
  'Unknown',
  'Original',
]);

const NL_SUBS_TAG = /(?<![^\s\[(_\-.,])nl[.\-_]?subs?(?=[\s\[(\)\]_.\-,]|$)/i;

/** Stream URLs are not release names; a `.nl` or `.pl` host would look Dutch or Polish. */
const STREAM_URL =
  /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?\/\S*)$/i;

function releaseTexts(stream: ParsedStream): string[] {
  const firstDescriptionLine = stream.originalDescription?.split('\n')[0];
  return [
    ...new Set(
      [
        stream.filename,
        stream.folderName,
        stream.originalName,
        firstDescriptionLine,
      ].filter(
        (text): text is string =>
          !!text?.trim() && !STREAM_URL.test(text.trim())
      )
    ),
  ];
}

/**
 * Languages marked on the release name. `parsedFile.languages` is not used:
 * title matching can infer a language onto a stream whose name marked none.
 */
export function markedAudioLanguages(stream: ParsedStream): string[] {
  const found = new Set<string>();
  for (const text of releaseTexts(stream)) {
    for (const language of FileParser.parse(text).languages) {
      found.add(language);
    }
    if (NL_SUBS_TAG.test(text)) found.add('Dutch');
  }
  return [...found];
}

/**
 * Keep a release when its name does not mark a language, or when it marks
 * English or Spanish (including Multi releases that also name one of those).
 * A release marked only with other languages is skipped.
 */
export function streamHasSupportedAudio(stream: ParsedStream): boolean {
  // Live TV names use country prefixes such as `FR:` and `NL:`; those are not
  // VOD audio tags, and dropping the channel would make it unplayable.
  if (stream.type === 'live') return true;
  const specific = markedAudioLanguages(stream).filter(
    (language) => !NON_SPECIFIC_LANGUAGE.has(language)
  );
  if (!specific.length) return true;
  return specific.some((language) => SUPPORTED_AUDIO.has(language));
}

export function streamsWithSupportedAudio(
  streams: ParsedStream[]
): ParsedStream[] {
  return streams.filter(streamHasSupportedAudio);
}
