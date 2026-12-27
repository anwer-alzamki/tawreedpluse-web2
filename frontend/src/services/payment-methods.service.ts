import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type { DeliveryMethod, DynamicPaymentMethod, PaymentFeeType, PaymentMethodType } from "@/types/models";

export interface PaymentMethodInput {
  code?: string | null;
  type: PaymentMethodType;
  nameEn: string;
  nameAr: string;
  providerNameEn?: string | null;
  providerNameAr?: string | null;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  instructionsEn?: string | null;
  instructionsAr?: string | null;
  logoUrl?: string | null;
  beneficiaryName?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  walletNumber?: string | null;
  phoneNumber?: string | null;
  transferDetailsEn?: string | null;
  transferDetailsAr?: string | null;
  feeType?: PaymentFeeType;
  feeValue?: string;
  availableCities?: string[];
  allowedDeliveryMethods?: DeliveryMethod[];
  minOrderAmount?: string | null;
  maxOrderAmount?: string | null;
  requiresTransferProof?: boolean;
  autoMarkPaidOnDelivery?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export interface PaymentMethodDeleteResult {
  id: string;
  deleted: boolean;
  archived: boolean;
  permanent: boolean;
  ordersCount: number;
  paymentsCount: number;
}

export const paymentMethodsService = {
  list: (params: ListParams = {}) => api.page<DynamicPaymentMethod>("/admin/payment-methods", params),
  get: (id: string) => api.get<DynamicPaymentMethod>(`/admin/payment-methods/${id}`),
  create: (body: PaymentMethodInput) => api.post<DynamicPaymentMethod>("/admin/payment-methods", body),
  update: (id: string, body: Partial<PaymentMethodInput>) => api.put<DynamicPaymentMethod>(`/admin/payment-methods/${id}`, body),
  setStatus: (id: string, isActive: boolean) => api.patch<DynamicPaymentMethod>(`/admin/payment-methods/${id}/status`, { isActive }),
  restore: (id: string, activate = true) => api.patch<DynamicPaymentMethod>(`/admin/payment-methods/${id}/restore`, { activate }),
  reorder: (ids: string[]) => api.patch<DynamicPaymentMethod[]>("/admin/payment-methods/reorder", { ids }),
  remove: (id: string) => api.delete<PaymentMethodDeleteResult>(`/admin/payment-methods/${id}`),
};
