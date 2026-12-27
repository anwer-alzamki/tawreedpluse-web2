export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SuccessEnvelope<T> {
  success: true;
  statusCode: number;
  message: string;
  data: T;
  meta?: PageMeta | Record<string, unknown>;
}

export interface ErrorEnvelope {
  success: false;
  statusCode: number;
  message: string | string[];
  errors?: unknown;
  path?: string;
  timestamp?: string;
}

export interface Paginated<T> {
  data: T[];
  meta: PageMeta;
}

export interface ListParams {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  [key: string]: string | number | boolean | undefined | null;
}

/** Prisma Decimal values arrive as strings, e.g. "149.00". */
export type Money = string;
