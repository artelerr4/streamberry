import { luminance } from './title-color';

/** Opaque logo pixels at or below this average luminance count as dark. */
const DARK_LOGO = 0.28;
const MIN_ALPHA = 32;

/**
 * Whether a logo's drawn pixels are dark. Transparent pixels are ignored, so a
 * black wordmark on a clear field reads as dark and a white one does not.
 */
export function logoIsDark(data: ArrayLike<number>): boolean {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha < MIN_ALPHA) continue;
    sum += luminance({
      r: data[i] ?? 0,
      g: data[i + 1] ?? 0,
      b: data[i + 2] ?? 0,
    });
    n++;
  }
  return n > 0 && sum / n <= DARK_LOGO;
}

/** Read a loaded logo and say whether its ink is dark. */
export async function logoToneOf(
  image: HTMLImageElement
): Promise<'dark' | 'light' | null> {
  const src = image.currentSrc || image.src;
  if (!src) return null;
  try {
    const bitmap = await createImageBitmap(image);
    const width = Math.max(1, Math.min(64, bitmap.width));
    const height = Math.max(
      1,
      Math.round((bitmap.height / bitmap.width) * width)
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return logoIsDark(ctx.getImageData(0, 0, width, height).data)
      ? 'dark'
      : 'light';
  } catch {
    return null;
  }
}
