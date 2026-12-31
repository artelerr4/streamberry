/** Pick one TheSportsDB team. A partial name is used only when it is unique. */
export function pickSportsDbTeam<T extends { strTeam?: string }>(
  name: string,
  teams: T[]
): T | undefined {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  const exact = teams.find(
    (item) => item.strTeam?.trim().toLowerCase() === wanted
  );
  if (exact) return exact;
  const partial = teams.filter((item) =>
    item.strTeam?.trim().toLowerCase().includes(wanted)
  );
  return partial.length === 1 ? partial[0] : undefined;
}

/** Raster type from the file signature. HTML and SVG are rejected. */
export function rasterBadgeType(buf: Buffer): string | undefined {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  )
    return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return 'image/jpeg';
  if (
    buf.length >= 6 &&
    buf.subarray(0, 3).toString('ascii') === 'GIF' &&
    (buf[3] === 0x38 || buf[3] === 0x39)
  )
    return 'image/gif';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp';
  return undefined;
}
