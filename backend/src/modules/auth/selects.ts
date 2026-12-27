import { Prisma } from '@prisma/client';

/** Customer fields safe to return to the customer themself or to authorised staff. Never includes passwordHash. */
export const CUSTOMER_PUBLIC_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  avatar: true,
  city: true,
  status: true,
  qualificationStatus: true,
  isWholesaleBuyer: true,
  businessName: true,
  businessAddress: true,
  qualificationNotes: true,
  qualifiedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerSelect;

export const USER_PUBLIC_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  avatar: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;
