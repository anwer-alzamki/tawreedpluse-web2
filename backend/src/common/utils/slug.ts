import { randomBytes } from 'crypto';

/** URL slug from Latin text; falls back to a random suffix for non-Latin input. */
export function slugify(input: string): string {
  const base = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || `item-${randomBytes(3).toString('hex')}`;
}

export function uniqueSlug(input: string): string {
  return `${slugify(input)}-${randomBytes(2).toString('hex')}`;
}
