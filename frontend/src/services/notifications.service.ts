import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type { AppNotification } from "@/types/models";

export interface PushPayload {
  /** Limit to these customers; omit for all active customers */
  customerIds?: string[];
  imageUrl?: string;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  data?: Record<string, string>;
}

export const notificationsService = {
  list: (params: ListParams) => api.page<AppNotification>("/admin/notifications", params),
  unreadCount: () => api.get<{ count: number }>("/admin/notifications/unread-count"),
  markRead: (id: string) => api.patch<{ id: string; read: boolean }>(`/admin/notifications/${id}/read`),
  markAllRead: () => api.post<{ updated: number }>("/admin/notifications/read-all"),
  push: (payload: PushPayload) => api.post<{ queued: boolean }>("/admin/notifications/push", payload),
};
