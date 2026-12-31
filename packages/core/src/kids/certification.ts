/**
 * Minimum viewing age behind a certification, for kids-profile filtering.
 *
 * Reimplemented from public rating systems. Inspired by ARVIO's country-aware
 * marks (Apache-2.0); no ARVIO source is copied here.
 *
 * The profile's own country and the US are both read when both are known, and
 * the stricter one counts. A value this table cannot read is treated as missing.
 */

export const KIDS_CAPS = ['G', 'PG', 'PG-13'] as const;
export type KidsCap = (typeof KIDS_CAPS)[number];

/** Highest minimum-age a cap still allows. */
export const KIDS_CAP_MAX_AGE: Record<KidsCap, number> = {
  G: 0,
  PG: 10,
  'PG-13': 14,
};

const NAMED_AGES: Record<string, number> = {
  // US film. PG is parental guidance, not an age; family films sit here.
  G: 0,
  PG: 7,
  'PG-13': 13,
  R: 17,
  'NC-17': 18,
  // US TV
  'TV-Y': 0,
  'TV-Y7': 7,
  'TV-Y7-FV': 7,
  'TV-G': 0,
  'TV-PG': 10,
  'TV-14': 14,
  'TV-MA': 17,
  // UK
  U: 0,
  UC: 0,
  '12A': 12,
  R18: 18,
  // All-ages markers. "E" (exempt) is unclassified, not for children.
  L: 0,
  AL: 0,
  TP: 0,
  ALL: 0,
  C: 0,
  C8: 8,
  // AU
  M: 15,
};

/** Marks that mean something else per country. Checked before NAMED_AGES. */
const COUNTRY_AGES: Record<string, Record<string, number>> = {
  IT: { T: 0 },
  SE: { BTL: 0 },
  DK: { A: 0 },
  ES: { A: 0, AI: 0, 'A/I': 0, APTA: 0, TP: 0 },
  IN: { U: 0, UA: 12, 'U/A': 12, A: 18, S: 18 },
};

const DIGITS = /(\d{1,2})/g;

const UNREADABLE = new Set(['NR', 'UR', 'UNRATED', 'NOT RATED', 'E', 'N/A']);

/** ISO 3166-1 region from a language tag such as `en-GB` or `it`. */
export function regionOf(language?: string | null): string {
  if (!language) return 'US';
  const parts = language.trim().replace('_', '-').split('-');
  const region = parts.find((p, i) => i > 0 && /^[A-Za-z]{2}$/.test(p));
  if (region) return region.toUpperCase();
  const lang = parts[0]?.toLowerCase();
  const FROM_LANG: Record<string, string> = {
    it: 'IT',
    sv: 'SE',
    da: 'DK',
    es: 'ES',
    hi: 'IN',
    en: 'US',
    de: 'DE',
    fr: 'FR',
    nl: 'NL',
    pt: 'BR',
    ja: 'JP',
    ko: 'KR',
  };
  return (lang && FROM_LANG[lang]) || 'US';
}

/** The minimum age for a certification in `region`, or null when unreadable. */
export function minimumAge(
  certification: string | null | undefined,
  region?: string | null
): number | null {
  const value = certification?.trim().toUpperCase();
  if (!value || UNREADABLE.has(value)) return null;
  const country = region?.toUpperCase();
  if (country && COUNTRY_AGES[country]?.[value] != null) {
    return COUNTRY_AGES[country][value];
  }
  if (NAMED_AGES[value] != null) return NAMED_AGES[value];
  const digits = [...value.matchAll(DIGITS)].map((m) => Number(m[1]));
  // "MA15+", "PG12", "FSK 16" carry one number; two numbers is not a rating.
  if (digits.length !== 1) return null;
  const age = digits[0]!;
  return age >= 0 && age <= 21 ? age : null;
}

/** The stricter of two ages; one readable value is enough. */
export function strictestAge(
  ...ages: Array<number | null | undefined>
): number | null {
  const known = ages.filter((age): age is number => age != null);
  return known.length ? Math.max(...known) : null;
}

/**
 * Age used when the certification's country is unknown. A mark that means
 * different things in different countries counts as the strictest of those
 * meanings, so a client cannot soften `A` by sending another language.
 */
export function strictestKnownAge(
  certification: string | null | undefined,
  region?: string | null
): number | null {
  const value = certification?.trim().toUpperCase();
  if (!value) return null;
  const ages: Array<number | null> = [
    minimumAge(value, region),
    minimumAge(value, 'US'),
  ];
  for (const table of Object.values(COUNTRY_AGES)) {
    if (table[value] != null) ages.push(table[value]!);
  }
  return strictestAge(...ages);
}

export function isKidsCap(value: unknown): value is KidsCap {
  return (
    typeof value === 'string' &&
    (KIDS_CAPS as readonly string[]).includes(value)
  );
}
