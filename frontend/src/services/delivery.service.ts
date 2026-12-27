import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type {
  DeliveryMethod,
  DeliverySettings,
  PickupPoint,
  PickupPointDeleteResult,
} from "@/types/models";

export interface UpdateDeliverySettingsInput {
  fee?: string;
  isEnabled?: boolean;
  nameEn?: string;
  nameAr?: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  sortOrder?: number;
}

export interface PickupPointListParams extends ListParams {
  city?: string;
  area?: string;
  isActive?: boolean | string;
}

export interface CreatePickupPointInput {
  nameEn: string;
  nameAr: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  city: string;
  area: string;
  fullAddress: string;
  latitude?: number | null;
  longitude?: number | null;
  contactPhone: string;
  fee?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export type UpdatePickupPointInput = Partial<CreatePickupPointInput>;

export const deliveryService = {
  listSettings: () => api.get<DeliverySettings[]>("/admin/delivery/settings"),
  getSetting: (method: DeliveryMethod) =>
    api.get<DeliverySettings>(`/admin/delivery/settings/${method}`),
  updateSetting: (method: DeliveryMethod, body: UpdateDeliverySettingsInput) =>
    api.put<DeliverySettings>(`/admin/delivery/settings/${method}`, body),
  setMethodStatus: (method: DeliveryMethod, isEnabled: boolean) =>
    api.patch<DeliverySettings>(`/admin/delivery/settings/${method}/status`, { isEnabled }),
  setMethodFee: (method: DeliveryMethod, fee: string) =>
    api.patch<DeliverySettings>(`/admin/delivery/settings/${method}/fee`, { fee }),

  listPickupPoints: (params: PickupPointListParams) =>
    api.page<PickupPoint>("/admin/delivery/pickup-points", params),
  getPickupPoint: (id: string) =>
    api.get<PickupPoint>(`/admin/delivery/pickup-points/${id}`),
  createPickupPoint: (body: CreatePickupPointInput) =>
    api.post<PickupPoint>("/admin/delivery/pickup-points", body),
  updatePickupPoint: (id: string, body: UpdatePickupPointInput) =>
    api.put<PickupPoint>(`/admin/delivery/pickup-points/${id}`, body),
  setPickupPointStatus: (id: string, isActive: boolean) =>
    api.patch<PickupPoint>(`/admin/delivery/pickup-points/${id}/status`, { isActive }),
  setPickupPointFee: (id: string, fee: string | null) =>
    api.patch<PickupPoint>(`/admin/delivery/pickup-points/${id}/fee`, { fee }),
  removePickupPoint: (id: string) =>
    api.delete<PickupPointDeleteResult>(`/admin/delivery/pickup-points/${id}`),
};

