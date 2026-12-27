import type { WholesaleQualificationStatus } from '@prisma/client';

export interface AdminPrincipal {
  type: 'admin';
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  isSuperAdmin: boolean;
}

export interface CustomerPrincipal {
  type: 'customer';
  id: string;
  /** Customers may have no e-mail (phone is their primary identifier). */
  email: string | null;
  fullName: string;
  qualificationStatus?: WholesaleQualificationStatus;
}

export type Principal = AdminPrincipal | CustomerPrincipal;

export interface JwtPayload {
  sub: string;
  typ: 'admin' | 'customer';
  email: string | null;
}

export const JWT_AUDIENCE = {
  admin: 'tawreed-admin',
  customer: 'tawreed-customer',
} as const;

/** Accepted during safe transition from legacy SHELY tokens to Tawreed Plus tokens. */
export const JWT_ACCEPTED_AUDIENCES = {
  admin: ['tawreed-admin', 'shely-admin'],
  customer: ['tawreed-customer', 'shely-customer'],
} as const;

export const JWT_ISSUER = 'tawreed-api';
export const JWT_ACCEPTED_ISSUERS = ['tawreed-api', 'shely-api'] as const;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}
