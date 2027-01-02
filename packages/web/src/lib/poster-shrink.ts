/** Phone startup tiles: 160×240 JPEGs shrunk from harvested poster bytes. */

export const TILE_W = 160;
export const TILE_H = 240;
export const JPEG_QUALITY = 0.72;
/** Blank 160×240 canvas JPEGs sit near 1 KB; a real tile is larger. */
export const MIN_JPEG_BYTES = 1800;
const MIN_UNIQUE_COLORS = 8;
const MIN_LUMA_RANGE = 18;

export type CanvasPaint = {
  unique: number;
  min: number;
  max: number;
  painted: boolean;
};

/** MIME from a data URL, without the payload. */
export function posterMime(src: string): string {
  const comma = src.indexOf(',');
  const head = comma < 0 ? src.slice(0, 48) : src.slice(5, comma);
  return (head.split(';')[0] || 'unknown').toLowerCase();
}

/** Decoded payload size in bytes, without reading the image. */
export function posterPayloadBytes(src: string): number {
  const comma = src.indexOf(',');
  if (comma < 0) return 0;
  const payload = src.slice(comma + 1);
  if (/;base64/i.test(src.slice(0, comma)))
    return Math.floor((payload.length * 3) / 4);
  return payload.length;
}

export function canvasPaint(ctx: CanvasRenderingContext2D): CanvasPaint {
  const { width, height } = ctx.canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const seen = new Set<number>();
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 16) {
    const luma = (data[i] * 3 + data[i + 1] * 4 + data[i + 2]) >> 3;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
    seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    if (seen.size >= MIN_UNIQUE_COLORS && max - min >= MIN_LUMA_RANGE) break;
  }
  return {
    unique: seen.size,
    min,
    max,
    painted: seen.size >= MIN_UNIQUE_COLORS && max - min >= MIN_LUMA_RANGE,
  };
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return (
    canvas.getContext('2d', { willReadFrequently: true }) ??
    canvas.getContext('2d')
  );
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number
): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, TILE_W, TILE_H);
  const scale = Math.max(TILE_W / width, TILE_H / height);
  const w = width * scale;
  const h = height * scale;
  ctx.drawImage(source, (TILE_W - w) / 2, (TILE_H - h) / 2, w, h);
}

async function blobDataUrl(blob: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i]);
  try {
    return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('poster'));
    image.src = src;
  });
}

async function decodeSource(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
} | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width && bitmap.height)
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: () => bitmap.close(),
        };
      bitmap.close();
    } catch {}
  }
  // Data URLs decode in Android WebView when a blob: image never paints.
  const dataUrl = await blobDataUrl(blob);
  if (!dataUrl) return null;
  try {
    const image = await loadImage(dataUrl);
    if (image.decode) await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) return null;
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => {},
    };
  } catch {
    return null;
  }
}

async function canvasJpeg(canvas: HTMLCanvasElement): Promise<string | null> {
  const data = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  if (data.startsWith('data:image/jpeg')) return data;
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
  );
  if (!blob || blob.type !== 'image/jpeg') return null;
  const url = await blobDataUrl(blob);
  return url?.startsWith('data:image/jpeg') ? url : null;
}

/** True when the data URL is a JPEG tile with non-uniform pixels. */
export async function posterHasPicture(src: string): Promise<boolean> {
  if (!src.startsWith('data:image/jpeg')) return false;
  if (posterPayloadBytes(src) < MIN_JPEG_BYTES) return false;
  try {
    const blob = await (await fetch(src)).blob();
    const decoded = await decodeSource(blob);
    if (!decoded) return false;
    const canvas = document.createElement('canvas');
    canvas.width = TILE_W;
    canvas.height = TILE_H;
    const ctx = context2d(canvas);
    if (!ctx) {
      decoded.close();
      return true;
    }
    drawCover(ctx, decoded.source, decoded.width, decoded.height);
    decoded.close();
    return canvasPaint(ctx).painted;
  } catch {
    return false;
  }
}

export function postersAreIdentical(posters: string[]): boolean {
  return (
    posters.length >= 2 && posters.every((poster) => poster === posters[0])
  );
}

/**
 * Shrink a fetched poster blob to a JPEG tile. Uses decoded bitmap pixels so
 * Android WebView does not store a blank canvas export.
 */
export async function shrinkPosterBlob(
  blob: Blob
): Promise<{ data: string; paint: CanvasPaint } | null> {
  const decoded = await decodeSource(blob);
  if (!decoded) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = TILE_W;
    canvas.height = TILE_H;
    const ctx = context2d(canvas);
    if (!ctx) return null;
    drawCover(ctx, decoded.source, decoded.width, decoded.height);
    const paint = canvasPaint(ctx);
    if (!paint.painted) return null;
    const data = await canvasJpeg(canvas);
    if (!data || posterPayloadBytes(data) < MIN_JPEG_BYTES) return null;
    return { data, paint };
  } catch {
    return null;
  } finally {
    decoded.close();
  }
}
