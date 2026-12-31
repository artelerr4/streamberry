export function sportsGuideSupportKey(support: {
  headers: boolean;
  youtube: boolean;
  torrent: boolean;
  usenet: boolean;
}): readonly [boolean, boolean, boolean, boolean] {
  return [support.headers, support.youtube, support.torrent, support.usenet];
}
