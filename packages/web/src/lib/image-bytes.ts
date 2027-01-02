/** Image MIME from magic bytes, so a CDN body labelled as HTML still decodes. */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  )
    return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1')
      return 'image/avif';
  }
  return null;
}

/** Bytes from the Android fetch-file bridge, which sends standard base64. */
export function bytesFromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The `Response` `fetchFile` builds from a `file-fetched` bridge message. */
export function responseFromFetchedFile(
  status: number,
  data: string | null | undefined,
  headers?: Record<string, string> | null
): Response {
  const bytes = data ? bytesFromBase64(data) : new Uint8Array(0);
  const sniffed = sniffImageType(bytes);
  const type =
    sniffed ?? headers?.['Content-Type'] ?? headers?.['content-type'] ?? '';
  return new Response(new Blob([bytes], type ? { type } : undefined), {
    status: status || 502,
    headers: headers ?? undefined,
  });
}
