/**
 * Display cleanup for IPTV channel names. The source name is left unchanged;
 * callers keep it for search and for turning cleanup off.
 */

const QUALITY =
  /\b(?:UHD|FHD|HD|SD|4K|8K|HDR|HEVC|H\.?26[45]|AVC|1080[pi]?|720[pi]?|576[pi]?|480[pi]?|2160[pi]?|50\s*FPS|60\s*FPS)\b/gi;

const PROVIDER_JUNK =
  /\b(?:VIP|RAW|BACKUP|PLUS\+|OTT|IPTV|FULL HD|MULTI(?:AUDIO)?|MULTI-AUDIO)\b/gi;

const DECORATION = /[#*=_~|•·]+/g;

/** ISO-like and common IPTV region tags used as a prefix, not as the whole name. */
const REGION =
  /^(?:UK|GB|US|USA|CA|AU|NZ|IE|FR|DE|IT|ES|PT|NL|BE|CH|AT|SE|NO|DK|FI|PL|CZ|SK|HU|RO|BG|GR|TR|RU|UA|IL|AE|SA|QA|EG|ZA|IN|PK|BD|LK|CN|JP|KR|TW|HK|SG|MY|TH|VN|PH|ID|BR|MX|AR|CL|CO|PE|LAT|LATAM|EX-YU|YU|AL|HR|RS|BA|MK|SI)\b/;

const BRACKETED = /[\[\(\{]([^\]\)\}]{1,24})[\]\)\}]/g;

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

const squash = (text: string) =>
  text
    .replace(/[|:/\\]+/g, ' ')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function stripRegionPrefix(name: string, spacedRegion: boolean): string {
  const trimmed = name.trim();
  const tagged = trimmed.match(
    /^(?:[\[\(\{]|[|])?\s*([A-Za-z]{2,6})\s*(?:[\]\)\}]|[|])?\s*[:|\-–—/]\s*(.+)$/
  );
  if (tagged && REGION.test(tagged[1].toUpperCase()) && tagged[2].trim())
    return tagged[2].trim();
  if (!spacedRegion) return trimmed;
  const spaced = trimmed.match(/^([A-Z]{2,6})\s+(.+)$/);
  if (
    spaced &&
    REGION.test(spaced[1]) &&
    spaced[2].trim() &&
    !/^(?:network|gold|tv)\b/i.test(spaced[2])
  )
    return spaced[2].trim();
  return trimmed;
}

function stripBrackets(name: string): string {
  return name.replace(BRACKETED, (whole, inner: string) => {
    const tag = inner.trim();
    if (!tag) return ' ';
    if (REGION.test(tag.toUpperCase()) && tag.length <= 6) return ' ';
    if (
      new RegExp(QUALITY.source, 'i').test(tag) ||
      new RegExp(PROVIDER_JUNK.source, 'i').test(tag) ||
      /^(?:vip|raw|backup|hevc|hd|fhd|uhd|4k|sd)$/i.test(tag)
    )
      return ' ';
    return whole;
  });
}

/**
 * A shorter display name: region prefixes, quality tags, separators and
 * provider junk removed. Returns the original when cleanup would leave nothing.
 */
export function cleanChannelName(name: string | null | undefined): string {
  const original = (name ?? '').trim();
  if (!original) return '';
  const taggedRegion = /[\[\(\{|]|[:|\-–—/]/.test(original);
  let next = original.replace(DECORATION, ' ');
  next = stripRegionPrefix(next, taggedRegion);
  next = stripBrackets(next);
  next = next.replace(QUALITY, ' ').replace(PROVIDER_JUNK, ' ');
  QUALITY.lastIndex = 0;
  PROVIDER_JUNK.lastIndex = 0;
  next = squash(next);
  next = stripRegionPrefix(next, taggedRegion);
  next = squash(next);
  if (!next || next.length < 2) return original;
  return next;
}

/** Whether every search word is in the source name or the cleaned display name. */
export function channelNameMatches(
  name: string | null | undefined,
  words: string[]
): boolean {
  if (!words.length) return true;
  const original = fold(name ?? '');
  const cleaned = fold(cleanChannelName(name));
  return words.every(
    (word) => original.includes(word) || cleaned.includes(fold(word))
  );
}
