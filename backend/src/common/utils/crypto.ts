import { createHash, randomBytes, randomInt } from 'crypto';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 48) => randomBytes(bytes).toString('base64url');

/** Human-friendly reference such as SHL-261104-48213. */
export function referenceNumber(prefix: string, date = new Date()): string {
  const y = String(date.getUTCFullYear()).slice(2);
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${prefix}-${y}${m}${d}-${randomInt(10000, 99999)}`;
}
