import { BadRequestException } from '@nestjs/common';

export type AllowedKind = 'image' | 'document' | 'video';

/** ISO-BMFF brand at bytes 8-12 (after the `ftyp` box header at 4-8). */
const ftypBrand = (b: Buffer) => (b.subarray(4, 8).toString('ascii') === 'ftyp' ? b.subarray(8, 12).toString('ascii') : null);

const SIGNATURES: { mime: string; ext: string; kind: AllowedKind; test: (b: Buffer) => boolean }[] = [
  { mime: 'image/jpeg', ext: 'jpg', kind: 'image', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: 'image/png',
    ext: 'png',
    kind: 'image',
    test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    kind: 'image',
    test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  { mime: 'image/gif', ext: 'gif', kind: 'image', test: (b) => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { mime: 'application/pdf', ext: 'pdf', kind: 'document', test: (b) => b.subarray(0, 5).toString('ascii') === '%PDF-' },
  // Video: only accepted where a caller allows the 'video' kind (Beauty Studio application / preview videos).
  { mime: 'video/quicktime', ext: 'mov', kind: 'video', test: (b) => ftypBrand(b) === 'qt  ' },
  {
    mime: 'video/mp4',
    ext: 'mp4',
    kind: 'video',
    // Any other ISO-BMFF brand (isom, mp41, mp42, avc1, M4V…), excluding still-image containers (HEIC/AVIF).
    test: (b) => {
      const brand = ftypBrand(b);
      return brand !== null && brand !== 'qt  ' && !/^(heic|heix|mif1|msf1|avif)$/.test(brand);
    },
  },
  { mime: 'video/webm', ext: 'webm', kind: 'video', test: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
];

/**
 * Detects the real file type from magic bytes (the client-supplied MIME type
 * and extension are ignored) and enforces size limits.
 */
export function validateUpload(
  file: { buffer: Buffer; size: number } | undefined,
  allowed: AllowedKind[],
  maxBytes: number,
): { mime: string; ext: string; kind: AllowedKind } {
  if (!file || !file.buffer?.length) throw new BadRequestException('File is required');
  if (file.size > maxBytes) {
    throw new BadRequestException(`File exceeds the ${Math.round(maxBytes / 1024 / 1024)}MB limit`);
  }
  const sig = SIGNATURES.find((s) => s.test(file.buffer));
  if (!sig || !allowed.includes(sig.kind)) {
    const names = SIGNATURES.filter((s) => allowed.includes(s.kind)).map((s) => s.ext.toUpperCase());
    throw new BadRequestException(`Unsupported file type. Allowed: ${names.join(', ')}`);
  }
  return { mime: sig.mime, ext: sig.ext, kind: sig.kind };
}
