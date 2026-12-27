"use client";

import { useQuery } from "@tanstack/react-query";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import {
  deliveryService,
  type CreatePickupPointInput,
  type PickupPointListParams,
  type UpdateDeliverySettingsInput,
  type UpdatePickupPointInput,
} from "@/services/delivery.service";
import type { DeliveryMethod } from "@/types/models";

export const DELIVERY_QUERY_KEYS = {
  all: ["delivery"] as const,
  settings: () => ["delivery", "settings"] as const,
  setting: (method: DeliveryMethod) => ["delivery", "settings", method] as const,
  pickupPoints: (params: PickupPointListParams) =>
    ["delivery", "pickup-points", params] as const,
  pickupPoint: (id: string) => ["delivery", "pickup-point", id] as const,
  pickupPointSummaryActive: () =>
    ["delivery", "pickup-points", "summary", "active"] as const,
  pickupPointSummaryInactive: () =>
    ["delivery", "pickup-points", "summary", "inactive"] as const,
  pickupPointCities: () => ["delivery", "pickup-points", "cities"] as const,
};

export function useDeliverySettings(enabled = true) {
  return useQuery({
    queryKey: DELIVERY_QUERY_KEYS.settings(),
    queryFn: deliveryService.listSettings,
    enabled,
  });
}

export function usePickupPointSummary(enabled = true) {
  const activeQuery = useQuery({
    queryKey: DELIVERY_QUERY_KEYS.pickupPointSummaryActive(),
    queryFn: () =>
      deliveryService.listPickupPoints({ page: 1, limit: 1, isActive: true }),
    enabled,
  });

  const inactiveQuery = useQuery({
    queryKey: DELIVERY_QUERY_KEYS.pickupPointSummaryInactive(),
    queryFn: () =>
      deliveryService.listPickupPoints({ page: 1, limit: 1, isActive: false }),
    enabled,
  });

  const active = activeQuery.data?.meta.total ?? 0;
  const inactive = inactiveQuery.data?.meta.total ?? 0;

  return {
    active,
    inactive,
    total: active + inactive,
    isLoading: activeQuery.isLoading || inactiveQuery.isLoading,
    isError: activeQuery.isError || inactiveQuery.isError,
    refetch: () => {
      void activeQuery.refetch();
      void inactiveQuery.refetch();
    },
  };
}

export function usePickupPoints(params: PickupPointListParams, enabled = true) {
  return useQuery({
    queryKey: DELIVERY_QUERY_KEYS.pickupPoints(params),
    queryFn: () => deliveryService.listPickupPoints(params),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function usePickupPoint(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: DELIVERY_QUERY_KEYS.pickupPoint(id ?? ""),
    queryFn: () => deliveryService.getPickupPoint(id!),
    enabled: enabled && !!id,
  });
}

export function usePickupPointCities(enabled = true) {
  return useQuery({
    queryKey: DELIVERY_QUERY_KEYS.pickupPointCities(),
    queryFn: () => deliveryService.listPickupPoints({ page: 1, limit: 100 }),
    enabled,
  });
}

export function useUpdateDeliveryMethod(onSuccess?: () => void) {
  const { t } = useT();
  return useApiMutation(
    ({
      method,
      body,
    }: {
      method: DeliveryMethod;
      body: UpdateDeliverySettingsInput;
    }) => deliveryService.updateSetting(method, body),
    {
      success: t("delivery.methodUpdated"),
      invalidate: [DELIVERY_QUERY_KEYS.all],
      onSuccess: () => onSuccess?.(),
    },
  );
}

export function useToggleDeliveryMethodStatus(onSuccess?: () => void) {
  const { t } = useT();
  return useApiMutation(
    ({ method, isEnabled }: { method: DeliveryMethod; isEnabled: boolean }) =>
      deliveryService.setMethodStatus(method, isEnabled),
    {
      success: t("delivery.methodStatusUpdated"),
      invalidate: [DELIVERY_QUERY_KEYS.all],
      onSuccess: () => onSuccess?.(),
    },
  );
}

export function useCreatePickupPoint(onSuccess?: () => void) {
  const { t } = useT();
  return useApiMutation(
    (body: CreatePickupPointInput) => deliveryService.createPickupPoint(body),
    {
      success: t("delivery.pickupPoints.created"),
      invalidate: [DELIVERY_QUERY_KEYS.all],
      onSuccess: () => onSuccess?.(),
    },
  );
}

export function useUpdatePickupPoint(onSuccess?: () => void) {
  const { t } = useT();
  return useApiMutation(
    ({ id, body }: { id: string; body: UpdatePickupPointInput }) =>
      deliveryService.updatePickupPoint(id, body),
    {
      success: t("delivery.pickupPoints.updated"),
      invalidate: [DELIVERY_QUERY_KEYS.all],
      onSuccess: () => onSuccess?.(),
    },
  );
}

export function useTogglePickupPointStatus() {
  const { t } = useT();
  return useApiMutation(
    ({ id, isActive }: { id: string; isActive: boolean }) =>
      deliveryService.setPickupPointStatus(id, isActive),
    {
      success: (point) =>
        point.isActive
          ? t("delivery.pickupPoints.activated")
          : t("delivery.pickupPoints.deactivated"),
      invalidate: [DELIVERY_QUERY_KEYS.all],
    },
  );
}

export function useDeletePickupPoint() {
  const { t } = useT();
  return useApiMutation((id: string) => deliveryService.removePickupPoint(id), {
    success: t("delivery.pickupPoints.deleted"),
    invalidate: [DELIVERY_QUERY_KEYS.all],
  });
}
