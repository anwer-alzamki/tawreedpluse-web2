import type {
  WhatsAppConversationSummary,
  WhatsAppCustomerProfile,
  WhatsAppMessageItem,
} from "@/types/models";

export function conversationDisplayName(
  waCustomer?: Pick<WhatsAppCustomerProfile, "profileName" | "phone" | "waId" | "customer"> | null,
  fallback = "—",
): string {
  return (
    waCustomer?.customer?.fullName?.trim() ||
    waCustomer?.profileName?.trim() ||
    waCustomer?.phone?.trim() ||
    waCustomer?.waId?.trim() ||
    fallback
  );
}

export function conversationPhone(
  waCustomer?: Pick<WhatsAppCustomerProfile, "phone" | "waId" | "customer"> | null,
): string {
  return waCustomer?.customer?.phone || waCustomer?.phone || (waCustomer?.waId ? `+${waCustomer.waId}` : "—");
}

export function messagePreviewText(
  message: Pick<WhatsAppMessageItem, "textBody" | "type" | "hasMedia" | "mediaUrl"> | null | undefined,
  labels: { mediaAttached: string; noTextBody: string },
): string {
  if (!message) return labels.noTextBody;
  const text = message.textBody?.trim();
  if (text) return text;
  if (message.type === "IMAGE" || message.hasMedia || message.mediaUrl) {
    return labels.mediaAttached;
  }
  return labels.noTextBody;
}

export function sortChronologicalMessages(items: WhatsAppMessageItem[]): WhatsAppMessageItem[] {
  return [...items].sort((a, b) => {
    const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export function totalUnreadInPage(conversations: WhatsAppConversationSummary[]): number {
  return conversations.reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);
}
