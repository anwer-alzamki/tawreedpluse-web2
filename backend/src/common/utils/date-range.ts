import { BadRequestException } from '@nestjs/common';

/** Parses optional ISO from/to; defaults to the last `defaultDays` days. `to` is inclusive end-of-day. */
export function resolveRange(from?: string, to?: string, defaultDays = 30): { from: Date; to: Date } {
  const end = to ? new Date(to) : new Date();
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) end.setUTCHours(23, 59, 59, 999);
  const start = from ? new Date(from) : new Date(end.getTime() - defaultDays * 86_400_000);
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) start.setUTCHours(0, 0, 0, 0);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new BadRequestException('Invalid date range');
  }
  if (start > end) throw new BadRequestException('"from" must be before "to"');
  return { from: start, to: end };
}

export function startOfMonth(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}
