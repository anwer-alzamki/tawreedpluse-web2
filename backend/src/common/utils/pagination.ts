export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** Marker class recognised by the TransformInterceptor to build the response envelope. */
export class ApiResult<T> {
  constructor(
    public readonly data: T,
    public readonly meta?: Record<string, unknown> | PageMeta,
    public readonly message?: string,
  ) {}
}

export function pageArgs(page = 1, limit = 20): { skip: number; take: number } {
  const p = Math.max(1, Math.floor(page));
  const l = Math.min(100, Math.max(1, Math.floor(limit)));
  return { skip: (p - 1) * l, take: l };
}

export function paginated<T>(items: T[], total: number, page = 1, limit = 20): ApiResult<T[]> {
  const l = Math.min(100, Math.max(1, Math.floor(limit)));
  return new ApiResult(items, {
    page: Math.max(1, Math.floor(page)),
    limit: l,
    total,
    totalPages: Math.max(1, Math.ceil(total / l)),
  });
}

export function withMessage<T>(data: T, message: string): ApiResult<T> {
  return new ApiResult(data, undefined, message);
}

/** Safely build a Prisma orderBy from user input against an allow-list. */
export function orderByFrom(
  sortBy: string | undefined,
  sortOrder: 'asc' | 'desc' | undefined,
  allowed: readonly string[],
  fallback: Record<string, 'asc' | 'desc'>,
): Record<string, 'asc' | 'desc'> {
  if (sortBy && allowed.includes(sortBy)) return { [sortBy]: sortOrder === 'asc' ? 'asc' : 'desc' };
  return fallback;
}
