import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/store/auth-store";
import { usePreferences } from "@/store/preferences-store";
import { RequirePermission } from "@/components/layout/require-permission";
import { NAV } from "@/components/layout/nav-config";
import { WhatsAppInboxView } from "../whatsapp-inbox-view";
import {
  conversationDisplayName,
  conversationPhone,
  messagePreviewText,
  sortChronologicalMessages,
} from "../whatsapp-helpers";
import type {
  AdminUser,
  WhatsAppConversationDetail,
  WhatsAppConversationSummary,
  WhatsAppMessageItem,
} from "@/types/models";
import type { Paginated } from "@/types/api";

jest.mock("zustand", () => {
  const actual = jest.requireActual("zustand");
  return {
    ...actual,
    create: <T,>(fn: unknown) => {
      const store = actual.create(fn);
      const useMock = (selector = (s: T) => s as unknown) => selector(store.getState());
      return Object.assign(useMock, store);
    },
  };
});

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/whatsapp",
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock("@/services/whatsapp.service", () => ({
  whatsappInboxService: {
    listConversations: jest.fn(),
    getConversation: jest.fn(),
    listMessages: jest.fn(),
    markRead: jest.fn(),
    generateAiDraft: jest.fn(),
    getSandboxStatus: jest.fn(),
    getControls: jest.fn(),
    updateControls: jest.fn(),
    sendManualMessage: jest.fn(),
  },
}));

const SUPPORT_ADMIN: AdminUser = {
  id: "adm-1",
  email: "support@tawreedpluse.ye",
  fullName: "Support Staff",
  isActive: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  roles: ["CUSTOMER_SUPPORT"],
  permissions: ["whatsapp:view", "customers:view", "orders:view"],
  isSuperAdmin: false,
};

const NO_WA_ADMIN: AdminUser = {
  ...SUPPORT_ADMIN,
  id: "adm-2",
  roles: ["ACCOUNTANT"],
  permissions: ["reports:view"],
};

const CONV_1: WhatsAppConversationSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  waCustomerId: "wac-1",
  status: "ACTIVE",
  stage: "BROWSING",
  lastOrderId: null,
  lastMessageAt: "2026-12-28T11:57:55.817Z",
  createdAt: "2026-12-28T09:00:00.000Z",
  updatedAt: "2026-12-28T11:57:55.817Z",
  unreadCount: 2,
  messageCount: 2,
  lastMessage: {
    id: "msg-2",
    conversationId: "11111111-1111-4111-8111-111111111111",
    direction: "INBOUND",
    type: "TEXT",
    status: "RECEIVED",
    textBody: "مرحباً نحتاج تسعيرة ورق A4",
    mediaUrl: null,
    hasMedia: false,
    errorCode: null,
    errorMessage: null,
    sentAt: null,
    deliveredAt: null,
    readAt: null,
    createdAt: "2026-12-28T11:57:55.817Z",
  },
  waCustomer: {
    id: "wac-1",
    waId: "967771918046",
    phone: "+967771918046",
    profileName: "أحمد التجاري",
    locale: "ar",
    customerId: "cust-1",
    lastSeenAt: "2026-12-28T11:57:55.817Z",
    customer: {
      id: "cust-1",
      fullName: "شركة النور للتوريدات",
      phone: "+967771918046",
      email: "noor@example.com",
      avatar: null,
      city: "Aden",
      status: "ACTIVE",
      qualificationStatus: "ELIGIBLE",
      isWholesaleBuyer: true,
      businessName: "مكتبة النور",
      orderCount: 1,
      totalSpend: "9000.00",
    },
  },
};

const CONV_1_DETAIL: WhatsAppConversationDetail = {
  id: CONV_1.id,
  waCustomerId: CONV_1.waCustomerId,
  status: CONV_1.status,
  stage: CONV_1.stage,
  lastOrderId: null,
  lastMessageAt: CONV_1.lastMessageAt,
  createdAt: CONV_1.createdAt,
  updatedAt: CONV_1.updatedAt,
  unreadCount: 2,
  messageCount: 2,
  waCustomer: CONV_1.waCustomer!,
  recentOrders: [
    {
      id: "ord-1",
      orderNumber: "TWD-261228-10001",
      status: "CONFIRMED",
      paymentStatus: "UNPAID",
      totalAmount: "9000.00",
      currency: "YER",
      placedAt: "2026-12-28T10:00:00.000Z",
    },
  ],
};

const MESSAGES: WhatsAppMessageItem[] = [
  {
    id: "msg-2",
    conversationId: CONV_1.id,
    direction: "INBOUND",
    type: "TEXT",
    status: "RECEIVED",
    textBody: "مرحباً نحتاج تسعيرة ورق A4",
    mediaUrl: null,
    hasMedia: false,
    errorCode: null,
    errorMessage: null,
    sentAt: null,
    deliveredAt: null,
    readAt: null,
    createdAt: "2026-12-28T11:57:55.817Z",
  },
  {
    id: "msg-1",
    conversationId: CONV_1.id,
    direction: "OUTBOUND",
    type: "INTERACTIVE",
    status: "DELIVERED",
    textBody: "أهلاً بكم في توريد بلس",
    mediaUrl: null,
    hasMedia: false,
    errorCode: null,
    errorMessage: null,
    sentAt: "2026-12-28T11:56:00.000Z",
    deliveredAt: "2026-12-28T11:56:02.000Z",
    readAt: null,
    createdAt: "2026-12-28T11:56:00.000Z",
  },
];

function renderWithQueryClient(ui: React.ReactElement, seed?: (qc: QueryClient) => void) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  seed?.(qc);
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("WhatsApp Inbox helpers & views", () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: "tok", user: SUPPORT_ADMIN, status: "authenticated" });
    usePreferences.setState({ locale: "en" });
  });

  it("includes WhatsApp Inbox navigation item gated by whatsapp:view", () => {
    const allItems = NAV.flatMap((g) => g.items);
    const waItem = allItems.find((i) => i.href === "/whatsapp");
    expect(waItem).toBeDefined();
    expect(waItem?.permission).toBe("whatsapp:view");
    expect(waItem?.labelKey).toBe("nav.whatsappInbox");
  });

  it("formats display names, phones, media previews, and sorts messages chronologically", () => {
    expect(conversationDisplayName(CONV_1.waCustomer)).toBe("شركة النور للتوريدات");
    expect(conversationPhone(CONV_1.waCustomer)).toBe("+967771918046");
    expect(
      messagePreviewText(
        { textBody: null, type: "IMAGE", hasMedia: true, mediaUrl: null },
        { mediaAttached: "Media attachment", noTextBody: "No text content" },
      ),
    ).toBe("Media attachment");

    const sorted = sortChronologicalMessages(MESSAGES);
    expect(sorted.map((m) => m.id)).toEqual(["msg-1", "msg-2"]);
  });

  it("enforces whatsapp:view permission guard on the Inbox page", () => {
    useAuthStore.setState({ accessToken: "tok", user: NO_WA_ADMIN, status: "authenticated" });
    const html = renderWithQueryClient(
      <RequirePermission permission="whatsapp:view">
        <WhatsAppInboxView />
      </RequirePermission>,
    );
    expect(html).toContain("Access restricted");
    expect(html).not.toContain("composer");
  });

  it("renders loading skeletons when conversations query is pending", () => {
    const html = renderWithQueryClient(<WhatsAppInboxView />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Read-only phase");
  });

  it("renders empty state when there are zero conversations", () => {
    const emptyPage: Paginated<WhatsAppConversationSummary> = {
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(
        ["whatsapp", "conversations", { page: 1, limit: 20 }],
        emptyPage,
      );
    });
    expect(html).toContain("No WhatsApp conversations yet");
    expect(html).toContain("Select a conversation");
  });

  it("renders error state cleanly when the conversations API fails", () => {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false, retryOnMount: false, refetchOnMount: false, staleTime: Infinity },
      },
    });
    const queryKey = ["whatsapp", "conversations", { page: 1, limit: 20 }];
    qc.getQueryCache()
      .build(qc, { queryKey })
      .setState({
        status: "error",
        error: new Error("Network failure"),
        errorUpdatedAt: Date.now(),
        errorUpdateCount: 1,
        fetchStatus: "idle",
      });

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <WhatsAppInboxView />
      </QueryClientProvider>,
    );
    expect(html).toContain("Network failure");
    expect(html).toContain("Try again");
  });

  it("renders conversations, unread badge, chronological messages, customer profile, and disabled composer in English LTR", () => {
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: MESSAGES,
      meta: { page: 1, limit: 30, total: 2, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).toContain('dir="ltr"');
    expect(html).toContain("2 unread");
    expect(html).toContain("شركة النور للتوريدات");
    expect(html).toContain("مكتبة النور");
    expect(html).toContain("TWD-261228-10001");
    expect(html).toContain("مرحباً نحتاج تسعيرة ورق A4");
    expect(html).toContain("أهلاً بكم في توريد بلس");
    expect(html).toContain("Inbound");
    expect(html).toContain("Outbound");
    expect(html).toContain("Generate AI Draft");
    expect(html).toContain("Sending is not enabled yet");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-disabled="true"/);
    expect(html).toContain('aria-disabled="true"');
  });

  it("renders Arabic RTL layout, Generate AI Draft button, and disabled Send button when locale is ar", () => {
    usePreferences.setState({ locale: "ar" });
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: MESSAGES,
      meta: { page: 1, limit: 30, total: 2, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).toContain('dir="rtl"');
    expect(html).toContain("صندوق وارد واتساب");
    expect(html).toContain("وضع القراءة فقط");
    expect(html).toContain("توليد مسودة ذكاء اصطناعي");
    expect(html).toContain("الإرسال غير مفعّل بعد");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-disabled="true"/);
  });

  it("calls POST /admin/whatsapp/conversations/:id/ai-draft via whatsappInboxService without sending messages", async () => {
    const { api } = await import("@/lib/api-client");
    const { whatsappInboxService: realService } = jest.requireActual<typeof import("@/services/whatsapp.service")>(
      "@/services/whatsapp.service",
    );
    const postSpy = jest.spyOn(api, "post").mockResolvedValueOnce({
      conversationId: CONV_1.id,
      draftText: "حياك الله! متوفر عندنا ورق A4 بسعر الجملة.",
      language: "ar",
      productCards: [],
      usedFallback: false,
      requiresHumanReview: true,
    });

    const result = await realService.generateAiDraft(CONV_1.id, { language: "ar" });
    expect(postSpy).toHaveBeenCalledWith(`/admin/whatsapp/conversations/${CONV_1.id}/ai-draft`, { language: "ar" });
    expect(result.requiresHumanReview).toBe(true);
    expect(result.draftText).toContain("ورق A4");
    postSpy.mockRestore();
  });

  it("provides localized AI draft loading, error, human-review badge, and editable composer labels in EN and AR", async () => {
    const en = (await import("@/lib/i18n/en")).default;
    const ar = (await import("@/lib/i18n/ar")).default;

    expect(en.whatsappInbox.generateAiDraft).toBe("Generate AI Draft");
    expect(en.whatsappInbox.generatingAiDraft).toContain("Generating");
    expect(en.whatsappInbox.aiDraftBadge).toContain("Requires human review");
    expect(en.whatsappInbox.aiDraftError).toContain("Could not generate");

    expect(ar.whatsappInbox.generateAiDraft).toBe("توليد مسودة ذكاء اصطناعي");
    expect(ar.whatsappInbox.generatingAiDraft).toContain("جارٍ");
    expect(ar.whatsappInbox.aiDraftBadge).toContain("تتطلب مراجعة بشرية");
    expect(ar.whatsappInbox.aiDraftError).toContain("تعذر");
    expect(en.whatsappInbox.messageStatus.DELIVERED).toBe("Delivered");
    expect(ar.whatsappInbox.messageStatus.DELIVERED).toBe("تم التسليم");
    expect(en.whatsappInbox.sendConfirmTitle).toContain("Confirm");
    expect(ar.whatsappInbox.autoReplyConfirmTitle).toContain("تأكيد");
  });

  it("renders active composer and independent outbound controls when effectiveManualSendEnabled is true and user has whatsapp:send + settings:update", () => {
    useAuthStore.setState({
      user: {
        ...SUPPORT_ADMIN,
        permissions: ["whatsapp:view", "whatsapp:send", "customers:view", "orders:view", "settings:update"],
      },
    });
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: MESSAGES,
      meta: { page: 1, limit: 30, total: 2, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "controls"], {
        manualSendEnabled: true,
        autoReplyEnabled: false,
        effectiveManualSendEnabled: true,
        effectiveAutoReplyEnabled: false,
        outboundConfigured: true,
        approvedTemplates: ["hello_world"],
        envFlags: {
          whatsappEnabled: true,
          autoReplyEnabled: false,
          sandboxMode: false,
        },
      });
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).toContain("Outbound enabled");
    expect(html).toContain("Manual Inbox Sending");
    expect(html).toContain("Gemini Automatic Replies");
    expect(html).not.toContain("Sending is not enabled yet");
    expect(html).not.toContain("requires the whatsapp:send permission");
  });

  it("keeps Send disabled and shows view-only notice when user has whatsapp:view without whatsapp:send", () => {
    useAuthStore.setState({
      user: SUPPORT_ADMIN,
    });
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: MESSAGES,
      meta: { page: 1, limit: 30, total: 2, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "controls"], {
        manualSendEnabled: true,
        autoReplyEnabled: false,
        effectiveManualSendEnabled: true,
        effectiveAutoReplyEnabled: false,
        outboundConfigured: true,
        approvedTemplates: ["hello_world"],
        envFlags: {
          whatsappEnabled: true,
          autoReplyEnabled: false,
          sandboxMode: false,
        },
      });
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).toContain("Manual sending requires the whatsapp:send permission");
    expect(html).toContain('aria-disabled="true"');
  });

  it("calls updateControls and sendManualMessage with idempotency key and confirmation flags", async () => {
    const { api } = await import("@/lib/api-client");
    const { whatsappInboxService: realService } = jest.requireActual<typeof import("@/services/whatsapp.service")>(
      "@/services/whatsapp.service",
    );
    const patchSpy = jest.spyOn(api, "patch").mockResolvedValueOnce({
      manualSendEnabled: true,
      autoReplyEnabled: true,
      effectiveManualSendEnabled: true,
      effectiveAutoReplyEnabled: true,
    });
    const postSpy = jest.spyOn(api, "post").mockResolvedValueOnce({
      messageId: "msg-out-1",
      externalMessageId: "wamid.out.1",
      status: "SENT",
      errorCode: null,
      errorMessage: null,
      mode: "MANUAL",
    });

    await realService.updateControls({ autoReplyEnabled: true, confirmAutoReply: true });
    expect(patchSpy).toHaveBeenCalledWith("/admin/whatsapp/controls", {
      autoReplyEnabled: true,
      confirmAutoReply: true,
    });

    const sent = await realService.sendManualMessage(CONV_1.id, {
      text: "حياك الله، تم تأكيد السعر.",
      clientMessageId: "cid-12345678",
      confirmed: true,
    });
    expect(postSpy).toHaveBeenCalledWith(`/admin/whatsapp/conversations/${CONV_1.id}/send`, {
      text: "حياك الله، تم تأكيد السعر.",
      clientMessageId: "cid-12345678",
      confirmed: true,
    });
    expect(sent.status).toBe("SENT");

    patchSpy.mockRestore();
    postSpy.mockRestore();
  });

  it("displays non-technical Meta Display Name approval banner when controls.displayNameBlocked is true", () => {
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: MESSAGES,
      meta: { page: 1, limit: 30, total: 2, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "controls"], {
        manualSendEnabled: true,
        autoReplyEnabled: true,
        effectiveManualSendEnabled: true,
        effectiveAutoReplyEnabled: false,
        displayNameBlocked: true,
        outboundConfigured: true,
        approvedTemplates: [],
        envFlags: { whatsappEnabled: true, autoReplyEnabled: true, sandboxMode: false },
      });
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).toContain("Meta requires Display Name approval in WhatsApp Manager");
  });

  it("does not show Meta Display Name approval banner for historical #131037 messages when controls.displayNameBlocked is false", () => {
    const convPage: Paginated<WhatsAppConversationSummary> = {
      data: [CONV_1],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    };
    const msgPage: Paginated<WhatsAppMessageItem> = {
      data: [
        ...MESSAGES,
        {
          id: "msg-old-131037",
          conversationId: CONV_1.id,
          direction: "OUTBOUND",
          type: "TEXT",
          body: "Old failed reply",
          status: "FAILED",
          errorCode: "131037",
          errorMessage: "meta_131037_display_name_unapproved",
          createdAt: "2026-12-30T10:00:00.000Z",
        } as WhatsAppMessageItem,
      ],
      meta: { page: 1, limit: 30, total: 3, totalPages: 1 },
    };
    const html = renderWithQueryClient(<WhatsAppInboxView />, (qc) => {
      qc.setQueryData(["whatsapp", "controls"], {
        manualSendEnabled: true,
        autoReplyEnabled: true,
        effectiveManualSendEnabled: true,
        effectiveAutoReplyEnabled: true,
        displayNameBlocked: false,
        outboundConfigured: true,
        approvedTemplates: [],
        envFlags: { whatsappEnabled: true, autoReplyEnabled: true, sandboxMode: false },
      });
      qc.setQueryData(["whatsapp", "conversations", { page: 1, limit: 20 }], convPage);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id], CONV_1_DETAIL);
      qc.setQueryData(["whatsapp", "conversation", CONV_1.id, "messages", 1], msgPage);
    });

    expect(html).not.toContain("Meta requires Display Name approval in WhatsApp Manager");
  });
});
