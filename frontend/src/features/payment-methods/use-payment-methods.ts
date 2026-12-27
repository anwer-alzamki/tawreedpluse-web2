"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api-client";
import { useT } from "@/lib/i18n";
import type { ListParams } from "@/types/api";
import {
  paymentMethodsService,
  type PaymentMethodInput,
} from "@/services/payment-methods.service";

export const PAYMENT_METHOD_QUERY_KEYS = {
  all: ["payment-methods"] as const,
  list: (params: ListParams = {}) => ["payment-methods", "list", params] as const,
  detail: (id: string) => ["payment-methods", "detail", id] as const,
  summaryActive: () => ["payment-methods", "summary", "active"] as const,
  summaryDisabled: () => ["payment-methods", "summary", "disabled"] as const,
  summaryArchived: () => ["payment-methods", "summary", "archived"] as const,
  cities: () => ["payment-methods", "cities"] as const,
  activeForCheckout: () => ["payment-methods", "active-options"] as const,
};

export function usePaymentMethods(params: ListParams, enabled = true) {
  return useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.list(params),
    queryFn: () => paymentMethodsService.list(params),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function usePaymentMethod(id?: string, enabled = true) {
  return useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.detail(id ?? ""),
    queryFn: () => paymentMethodsService.get(id!),
    enabled: enabled && !!id,
  });
}

export function usePaymentMethodSummary(enabled = true) {
  const activeQuery = useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.summaryActive(),
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 1, status: "ACTIVE" }),
    enabled,
  });
  const disabledQuery = useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.summaryDisabled(),
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 1, status: "DISABLED" }),
    enabled,
  });
  const archivedQuery = useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.summaryArchived(),
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 1, status: "ARCHIVED" }),
    enabled,
  });

  const active = activeQuery.data?.meta.total ?? 0;
  const disabled = disabledQuery.data?.meta.total ?? 0;
  const archived = archivedQuery.data?.meta.total ?? 0;

  return {
    active,
    disabled,
    archived,
    totalLive: active + disabled,
    isLoading: activeQuery.isLoading || disabledQuery.isLoading || archivedQuery.isLoading,
    isError: activeQuery.isError || disabledQuery.isError || archivedQuery.isError,
  };
}

export function usePaymentMethodCities(enabled = true) {
  return useQuery({
    queryKey: PAYMENT_METHOD_QUERY_KEYS.cities(),
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 100, status: "ALL" }),
    enabled,
  });
}

export function useCreatePaymentMethod(onSuccess?: () => void) {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: (body: PaymentMethodInput) => paymentMethodsService.create(body),
    onSuccess: () => {
      toast.success(t("paymentMethods.created"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
      onSuccess?.();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

export function useUpdatePaymentMethod(onSuccess?: () => void) {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<PaymentMethodInput> }) =>
      paymentMethodsService.update(id, body),
    onSuccess: () => {
      toast.success(t("paymentMethods.updated"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
      onSuccess?.();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

export function useTogglePaymentMethodStatus(onSuccess?: () => void) {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      paymentMethodsService.setStatus(id, isActive),
    onSuccess: (_data, vars) => {
      toast.success(vars.isActive ? t("paymentMethods.enabled") : t("paymentMethods.disabled"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
      onSuccess?.();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

export function useRestorePaymentMethod(onSuccess?: () => void) {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: ({ id, activate = true }: { id: string; activate?: boolean }) =>
      paymentMethodsService.restore(id, activate),
    onSuccess: () => {
      toast.success(t("paymentMethods.restored"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
      onSuccess?.();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

export function useReorderPaymentMethods() {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: (ids: string[]) => paymentMethodsService.reorder(ids),
    onSuccess: () => {
      toast.success(t("paymentMethods.reordered"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

export function useDeletePaymentMethod(onSuccess?: () => void) {
  const qc = useQueryClient();
  const { t } = useT();
  return useMutation({
    mutationFn: (id: string) => paymentMethodsService.remove(id),
    onSuccess: (res) => {
      toast.success(res.archived ? t("paymentMethods.archived") : t("paymentMethods.deleted"));
      void qc.invalidateQueries({ queryKey: PAYMENT_METHOD_QUERY_KEYS.all });
      onSuccess?.();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}
