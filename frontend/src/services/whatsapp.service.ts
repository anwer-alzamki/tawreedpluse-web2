import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type {
  WhatsAppAiDraftResponse,
  WhatsAppControlsState,
  WhatsAppConversationDetail,
  WhatsAppConversationStatus,
  WhatsAppConversationSummary,
  WhatsAppManualSendResponse,
  WhatsAppMessageItem,
  WhatsAppSandboxStatus,
} from "@/types/models";

export interface WhatsAppConversationListParams extends ListParams {
  status?: WhatsAppConversationStatus;
  from?: string;
  to?: string;
  unreadOnly?: boolean;
}

export interface WhatsAppMessageListParams extends ListParams {
  sortOrder?: "asc" | "desc";
}

export const whatsappInboxService = {
  listConversations: (params: WhatsAppConversationListParams) =>
    api.page<WhatsAppConversationSummary>("/admin/whatsapp/conversations", params),
  getConversation: (id: string) =>
    api.get<WhatsAppConversationDetail>(`/admin/whatsapp/conversations/${id}`),
  listMessages: (id: string, params: WhatsAppMessageListParams = {}) =>
    api.page<WhatsAppMessageItem>(`/admin/whatsapp/conversations/${id}/messages`, params),
  markRead: (id: string) =>
    api.patch<{ conversationId: string; markedRead: number }>(`/admin/whatsapp/conversations/${id}/read`, {}),
  generateAiDraft: (id: string, body?: { language?: "ar" | "en" }) =>
    api.post<WhatsAppAiDraftResponse>(`/admin/whatsapp/conversations/${id}/ai-draft`, body ?? {}),
  getSandboxStatus: () =>
    api.get<WhatsAppSandboxStatus>("/admin/whatsapp/sandbox-status"),
  getControls: () =>
    api.get<WhatsAppControlsState>("/admin/whatsapp/controls"),
  updateControls: (body: {
    manualSendEnabled?: boolean;
    autoReplyEnabled?: boolean;
    confirmAutoReply?: boolean;
  }) => api.patch<WhatsAppControlsState>("/admin/whatsapp/controls", body),
  sendManualMessage: (
    id: string,
    body: {
      text?: string;
      templateName?: string;
      templateLanguage?: string;
      clientMessageId: string;
      confirmed: boolean;
    },
  ) => api.post<WhatsAppManualSendResponse>(`/admin/whatsapp/conversations/${id}/send`, body),
};
