/** Lower case, without accents, for organize search. */
export const foldName = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
