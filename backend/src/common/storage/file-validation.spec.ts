import { BadRequestException } from '@nestjs/common';
import { validateUpload } from './file-validation';

const file = (bytes: number[] | Buffer) => {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return { buffer, size: buffer.length };
};
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`, 'ascii'), Buffer.alloc(16)]);
const PNG = file([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const MB = 1024 * 1024;

describe('validateUpload', () => {
  it('keeps image detection unchanged and reports the kind', () => {
    expect(validateUpload(PNG, ['image'], MB)).toEqual({ mime: 'image/png', ext: 'png', kind: 'image' });
  });

  it('detects MP4, MOV and WebM when video is allowed', () => {
    expect(validateUpload(file(ftyp('isom')), ['image', 'video'], MB)).toMatchObject({ mime: 'video/mp4', ext: 'mp4', kind: 'video' });
    expect(validateUpload(file(ftyp('qt  ')), ['video'], MB)).toMatchObject({ mime: 'video/quicktime', ext: 'mov' });
    expect(validateUpload(file([0x1a, 0x45, 0xdf, 0xa3, 0, 0]), ['video'], MB)).toMatchObject({ mime: 'video/webm', ext: 'webm' });
  });

  it('rejects video where only images are allowed (existing upload endpoints)', () => {
    expect(() => validateUpload(file(ftyp('mp42')), ['image'], MB)).toThrow(BadRequestException);
  });

  it('does not treat HEIC/AVIF still images as MP4', () => {
    expect(() => validateUpload(file(ftyp('heic')), ['image', 'video'], MB)).toThrow(BadRequestException);
    expect(() => validateUpload(file(ftyp('avif')), ['image', 'video'], MB)).toThrow(BadRequestException);
  });

  it('enforces the size limit', () => {
    expect(() => validateUpload({ buffer: PNG.buffer, size: 2 * MB }, ['image'], MB)).toThrow(/exceeds/);
  });
});
