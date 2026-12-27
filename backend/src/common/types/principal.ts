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
}

export type Principal = AdminPrincipal | CustomerPrincipal;

export interface JwtPayload {
  sub: string;
  typ: 'admin' | 'customer';
  email: string | null;
}

export const JWT_AUDIENCE = {
  admin: 'shely-admin',
  customer: 'shely-customer',
} as const;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}
