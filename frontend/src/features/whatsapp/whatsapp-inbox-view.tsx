"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  Building2,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { Can } from "@/components/layout/require-permission";
import { whatsappInboxService } from "@/services/whatsapp.service";
import type {
  WhatsAppAiDraftResponse,
  WhatsAppControlsState,
  WhatsAppConversationDetail,
  WhatsAppConversationStatus,
  WhatsAppConversationSummary,
  WhatsAppMessageItem,
} from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DateRangePicker, rangeToQuery, type DateRange } from "@/components/shared/date-range-picker";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { CustomerAvatar } from "@/features/customers/customer-shared";
import { EmptyState, ErrorState } from "@/components/shared/states";
import {
  conversationDisplayName,
  conversationPhone,
  messagePreviewText,
  sortChronologicalMessages,
} from "./whatsapp-helpers";

const CONVERSATION_STATUSES: WhatsAppConversationStatus[] = [
  "ACTIVE",
  "AWAITING_CONFIRMATION",
  "COMPLETED",
  "ESCALATED",
];

type MobilePane = "list" | "messages" | "customer";

function ConversationListSkeleton() {
  return (
    <div className="space-y-2 p-3" aria-busy="true">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="rounded-lg border border-border p-3 space-y-2">
          <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 rounded-full shrink-0" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
          <Skeleton className="h-3 w-full" />
        </div>
      ))}
    </div>
  );
}

function MessageListSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-busy="true">
      <Skeleton className="h-16 w-2/3 rounded-xl" />
      <Skeleton className="ms-auto h-14 w-1/2 rounded-xl" />
      <Skeleton className="h-20 w-3/4 rounded-xl" />
    </div>
  );
}

function MessageBubble({ msg }: { msg: WhatsAppMessageItem }) {
  const { t } = useT();
  const f = useFormat();
  const isOutbound = msg.direction === "OUTBOUND";
  const typeLabel = t(`whatsappInbox.messageType.${msg.type}`);

  return (
    <li className={cn("flex flex-col gap-1", isOutbound ? "items-end" : "items-start")}>
      <article
        className={cn(
          "max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-sm shadow-sm sm:max-w-[75%]",
          isOutbound
            ? "border-primary/20 bg-primary-soft text-foreground"
            : "border-border bg-card text-foreground",
        )}
      >
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <Badge variant={isOutbound ? "default" : "outline"} className="gap-1 text-[10px]">
            {isOutbound ? <ArrowUpRight className="h-3 w-3" aria-hidden /> : <ArrowDownLeft className="h-3 w-3" aria-hidden />}
            {isOutbound ? t("whatsappInbox.outbound") : t("whatsappInbox.inbound")}
          </Badge>
          <Badge variant="muted" className="text-[10px]">
            {typeLabel}
          </Badge>
          <StatusBadge status={msg.status} className="text-[10px]" />
        </div>

        {(msg.hasMedia || msg.mediaUrl) && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {msg.mediaUrl ? (
              <a href={msg.mediaUrl} target="_blank" rel="noreferrer" className="truncate font-medium text-primary hover:underline">
                {t("whatsappInbox.mediaAttached")}
              </a>
            ) : (
              <span>{t("whatsappInbox.mediaAttached")}</span>
            )}
          </div>
        )}

        <p className={cn("whitespace-pre-wrap break-words leading-relaxed", !msg.textBody?.trim() && "italic text-muted-foreground")}>
          {msg.textBody?.trim() || t("whatsappInbox.noTextBody")}
        </p>

        {msg.errorMessage && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{msg.errorMessage}</span>
          </p>
        )}

        <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 text-[11px] text-muted-foreground">
          <time dateTime={msg.createdAt}>{f.dateTime(msg.createdAt)}</time>
        </div>
      </article>
    </li>
  );
}

function CustomerPanel({
  detail,
  isLoading,
  isError,
  error,
  onRetry,
}: {
  detail?: WhatsAppConversationDetail;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useT();
  const f = useFormat();

  if (isLoading) {
    return (
      <Card className="h-full">
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="text-sm">{t("whatsappInbox.customerPanelTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 pt-4">
          <Skeleton className="mx-auto h-14 w-14 rounded-full" />
          <Skeleton className="mx-auto h-4 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Card className="h-full">
        <CardContent className="pt-6">
          <ErrorState error={error} onRetry={onRetry} />
        </CardContent>
      </Card>
    );
  }

  const wa = detail?.waCustomer;
  const c = wa?.customer;
  if (!detail || !wa || !c) {
    return (
      <Card className="h-full">
        <CardContent className="pt-6">
          <EmptyState icon={UserRound} title={t("whatsappInbox.selectConversation")} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="h-full overflow-hidden">
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="text-sm">{t("whatsappInbox.customerPanelTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 pt-4 text-sm">
        <div className="flex flex-col items-center gap-2.5 text-center">
          <CustomerAvatar customer={{ fullName: c.fullName, avatar: c.avatar ?? undefined }} className="h-14 w-14 text-base" />
          <div className="min-w-0 max-w-full">
            <p className="truncate font-semibold text-foreground">{c.fullName}</p>
            {wa.profileName && wa.profileName !== c.fullName && (
              <p className="truncate text-xs text-muted-foreground">{wa.profileName}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <StatusBadge status={c.status} />
            <StatusBadge status={c.qualificationStatus} />
          </div>
        </div>

        <dl className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {t("common.phone")}
            </dt>
            <dd dir="ltr" className="font-medium tabular">
              {c.phone}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{t("whatsappInbox.waId")}</dt>
            <dd dir="ltr" className="text-xs text-muted-foreground tabular">
              {wa.waId}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{t("whatsappInbox.waLocale")}</dt>
            <dd className="uppercase text-xs font-medium">{wa.locale}</dd>
          </div>
          {c.email && (
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("common.email")}
              </dt>
              <dd dir="ltr" className="truncate text-xs">
                {c.email}
              </dd>
            </div>
          )}
          {c.city && (
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("common.city")}
              </dt>
              <dd>{c.city}</dd>
            </div>
          )}
          {c.businessName && (
            <div className="flex items-start justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("whatsappInbox.businessName")}
              </dt>
              <dd className="text-end font-medium">{c.businessName}</dd>
            </div>
          )}
          {c.businessAddress && (
            <div className="flex items-start justify-between gap-2">
              <dt className="text-muted-foreground">{t("whatsappInbox.businessAddress")}</dt>
              <dd className="text-end text-xs text-muted-foreground">{c.businessAddress}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{t("whatsappInbox.lastSeen")}</dt>
            <dd className="text-xs">{f.relative(wa.lastSeenAt)}</dd>
          </div>
        </dl>

        <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
          <div className="rounded-lg bg-muted/40 p-2.5 text-center">
            <p className="text-xs text-muted-foreground">{t("customers.orderCount")}</p>
            <p className="mt-0.5 font-semibold tabular">{f.number(c.orderCount)}</p>
          </div>
          <div className="rounded-lg bg-muted/40 p-2.5 text-center">
            <p className="text-xs text-muted-foreground">{t("customers.totalSpend")}</p>
            <p className="mt-0.5 font-semibold">
              <MoneyText value={c.totalSpend} />
            </p>
          </div>
        </div>

        <Can permission="customers:view">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={`/customers/${c.id}`}>
              <UserRound className="h-4 w-4" aria-hidden />
              {t("whatsappInbox.viewCustomerProfile")}
            </Link>
          </Button>
        </Can>

        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <ShoppingBag className="h-3.5 w-3.5" aria-hidden />
            {t("whatsappInbox.recentOrders")}
          </h3>
          {!detail.recentOrders.length ? (
            <p className="text-xs text-muted-foreground">{t("whatsappInbox.noOrders")}</p>
          ) : (
            <ul className="space-y-2" role="list">
              {detail.recentOrders.map((order) => (
                <li key={order.id} className="rounded-lg border border-border p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <Can permission="orders:view">
                      <Link href={`/orders/${order.id}`} className="font-semibold text-primary hover:underline" dir="ltr">
                        {order.orderNumber}
                      </Link>
                    </Can>
                    <StatusBadge status={order.status} className="text-[10px]" />
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-muted-foreground">
                    <span>{f.date(order.placedAt)}</span>
                    <MoneyText value={order.totalAmount} currency={order.currency} className="font-medium text-foreground" />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function WhatsAppInboxView() {
  const { t, locale } = useT();
  const f = useFormat();
  const can = usePermission();
  const hasSendPermission = can("whatsapp:send");
  const list = useListParams({ limit: 20 });
  const [dateRange, setDateRange] = useState<DateRange>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messagePage, setMessagePage] = useState(1);
  const [mobilePane, setMobilePane] = useState<MobilePane>("list");
  const [draftText, setDraftText] = useState("");
  const [draftMeta, setDraftMeta] = useState<Pick<WhatsAppAiDraftResponse, "language" | "usedFallback" | "requiresHumanReview"> | null>(null);
  const [clientMessageId, setClientMessageId] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `wa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const [sendConfirmOpen, setSendConfirmOpen] = useState(false);
  const [autoReplyConfirmOpen, setAutoReplyConfirmOpen] = useState(false);
  const [selectedTemplateName, setSelectedTemplateName] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);

  const rotateClientMessageId = () => {
    setClientMessageId(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `wa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    );
  };

  const controlsQuery = useQuery({
    queryKey: ["whatsapp", "controls"],
    queryFn: () => whatsappInboxService.getControls(),
  });

  const controls: WhatsAppControlsState | undefined = controlsQuery.data;
  const effectiveManualSendEnabled = Boolean(controls?.effectiveManualSendEnabled);
  const approvedTemplates = controls?.approvedTemplates ?? [];

  const conversationQuery = useMemo(() => {
    const q: Record<string, string | number | boolean | undefined> = { ...list.query };
    if (list.filters.unreadOnly === "true") q.unreadOnly = true;
    const range = rangeToQuery(dateRange);
    if (range.from) q.from = range.from;
    if (range.to) q.to = range.to;
    return q;
  }, [list.query, list.filters.unreadOnly, dateRange]);

  const listQuery = useQuery({
    queryKey: ["whatsapp", "conversations", conversationQuery],
    queryFn: () => whatsappInboxService.listConversations(conversationQuery),
    placeholderData: keepPreviousData,
  });

  const conversations = useMemo(() => listQuery.data?.data ?? [], [listQuery.data?.data]);
  const listMeta = listQuery.data?.meta;

  const activeConversationId = useMemo(() => {
    if (!conversations.length) return null;
    if (selectedId && conversations.some((c) => c.id === selectedId)) return selectedId;
    return conversations[0].id;
  }, [conversations, selectedId]);

  const detailQuery = useQuery({
    queryKey: ["whatsapp", "conversation", activeConversationId],
    queryFn: () => whatsappInboxService.getConversation(activeConversationId!),
    enabled: Boolean(activeConversationId),
  });

  const messagesQuery = useQuery({
    queryKey: ["whatsapp", "conversation", activeConversationId, "messages", messagePage],
    queryFn: () =>
      whatsappInboxService.listMessages(activeConversationId!, {
        page: messagePage,
        limit: 30,
        sortOrder: "desc",
      }),
    enabled: Boolean(activeConversationId),
    placeholderData: keepPreviousData,
  });

  const markRead = useApiMutation((id: string) => whatsappInboxService.markRead(id), {
    success: t("whatsappInbox.markedAsRead"),
    invalidate: [["whatsapp", "conversations"], ["whatsapp", "conversation"]],
  });

  const generateDraft = useApiMutation((id: string) => whatsappInboxService.generateAiDraft(id), {
    onSuccess: (res) => {
      setDraftText(res.draftText);
      setDraftMeta({
        language: res.language,
        usedFallback: res.usedFallback,
        requiresHumanReview: res.requiresHumanReview,
      });
    },
  });

  const updateControls = useApiMutation(
    (body: { manualSendEnabled?: boolean; autoReplyEnabled?: boolean; confirmAutoReply?: boolean }) =>
      whatsappInboxService.updateControls(body),
    {
      invalidate: [["whatsapp", "controls"]],
    },
  );

  const sendMessage = useApiMutation(
    (vars: {
      id: string;
      text?: string;
      templateName?: string;
      templateLanguage?: string;
      clientMessageId: string;
      confirmed: boolean;
    }) =>
      whatsappInboxService.sendManualMessage(vars.id, {
        text: vars.text,
        templateName: vars.templateName,
        templateLanguage: vars.templateLanguage,
        clientMessageId: vars.clientMessageId,
        confirmed: vars.confirmed,
      }),
    {
      success: (res) => (res.status === "FAILED" ? "" : t("whatsappInbox.sendSuccess")),
      invalidate: [["whatsapp", "controls"], ["whatsapp", "conversations"], ["whatsapp", "conversation"]],
      onSuccess: (res) => {
        if (res.status === "FAILED") {
          const is131037 =
            res.errorCode === "131037" || res.errorMessage === "meta_131037_display_name_unapproved";
          setSendError(
            is131037
              ? t("whatsappInbox.displayNameApprovalSendError")
              : res.errorMessage || t("whatsappInbox.sendError"),
          );
          rotateClientMessageId();
          return;
        }
        setSendError(null);
        setDraftText("");
        setDraftMeta(null);
        setSelectedTemplateName("");
        generateDraft.reset();
        rotateClientMessageId();
      },
    },
  );

  const orderedMessages = useMemo(
    () => sortChronologicalMessages(messagesQuery.data?.data ?? []),
    [messagesQuery.data?.data],
  );
  const messagesMeta = messagesQuery.data?.meta;

  const selectedSummary: WhatsAppConversationSummary | undefined = useMemo(
    () => conversations.find((c) => c.id === activeConversationId),
    [conversations, activeConversationId],
  );

  const selectedDetail = detailQuery.data;
  const activeUnreadCount = selectedDetail?.unreadCount ?? selectedSummary?.unreadCount ?? 0;

  const isDisplayNameBlocked = useMemo(
    () =>
      Boolean(controls?.displayNameBlocked) ||
      orderedMessages.some(
        (m) =>
          m.direction === "OUTBOUND" &&
          m.status === "FAILED" &&
          (m.errorCode === "131037" || m.errorMessage === "meta_131037_display_name_unapproved"),
      ),
    [controls?.displayNameBlocked, orderedMessages],
  );

  const isWindowExpired = useMemo(() => {
    const latestInbound = [...orderedMessages]
      .reverse()
      .find((m) => m.direction === "INBOUND");
    const lastInboundAt = latestInbound?.createdAt ?? selectedDetail?.waCustomer?.lastSeenAt ?? selectedSummary?.waCustomer?.lastSeenAt;
    if (!lastInboundAt) return true;
    return Date.now() - new Date(lastInboundAt).getTime() > 24 * 60 * 60 * 1000;
  }, [orderedMessages, selectedDetail?.waCustomer?.lastSeenAt, selectedSummary?.waCustomer?.lastSeenAt]);

  const handleSelectConversation = (id: string) => {
    setSelectedId(id);
    setMessagePage(1);
    setMobilePane("messages");
    setDraftText("");
    setDraftMeta(null);
    setSendError(null);
    setSelectedTemplateName("");
    rotateClientMessageId();
    generateDraft.reset();
    sendMessage.reset();
  };

  const handleClearFilters = () => {
    list.resetFilters();
    setDateRange({});
  };

  const hasAnyFilter = list.activeFilterCount > 0 || Boolean(dateRange.from || dateRange.to);

  return (
    <div dir={locale === "ar" ? "rtl" : "ltr"}>
      <PageHeader
        title={t("whatsappInbox.title")}
        description={t("whatsappInbox.subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={effectiveManualSendEnabled ? "success" : "muted"} className="gap-1.5">
              {effectiveManualSendEnabled ? (
                <Send className="h-3 w-3" aria-hidden />
              ) : (
                <Lock className="h-3 w-3" aria-hidden />
              )}
              {effectiveManualSendEnabled
                ? t("whatsappInbox.controlsActiveBadge")
                : t("whatsappInbox.readOnlyBadge")}
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void controlsQuery.refetch();
                void listQuery.refetch();
                if (activeConversationId) {
                  void detailQuery.refetch();
                  void messagesQuery.refetch();
                }
              }}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              {t("whatsappInbox.refresh")}
            </Button>
          </div>
        }
      />

      {/* Independent WhatsApp Outbound & Auto-Reply Controls */}
      <Can permission="settings:update">
        <Card className="mb-4">
          <CardContent className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={controls?.manualSendEnabled ? "default" : "outline"}
                  aria-pressed={Boolean(controls?.manualSendEnabled)}
                  disabled={updateControls.isPending}
                  onClick={() =>
                    updateControls.mutate({
                      manualSendEnabled: !controls?.manualSendEnabled,
                    })
                  }
                >
                  <Send className="h-3.5 w-3.5" aria-hidden />
                  {t("whatsappInbox.manualSendToggle")}
                </Button>
                <span className="hidden text-xs text-muted-foreground xl:inline">
                  {t("whatsappInbox.manualSendHint")}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={controls?.autoReplyEnabled ? "default" : "outline"}
                  aria-pressed={Boolean(controls?.autoReplyEnabled)}
                  disabled={updateControls.isPending}
                  onClick={() => {
                    if (controls?.autoReplyEnabled) {
                      updateControls.mutate({ autoReplyEnabled: false });
                    } else {
                      setAutoReplyConfirmOpen(true);
                    }
                  }}
                >
                  <Bot className="h-3.5 w-3.5" aria-hidden />
                  {t("whatsappInbox.autoReplyToggle")}
                </Button>
                <span className="hidden text-xs text-muted-foreground xl:inline">
                  {t("whatsappInbox.autoReplyHint")}
                </span>
              </div>
            </div>

            {controls && (!controls.envFlags.whatsappEnabled || !controls.outboundConfigured) && (
              <Badge variant="warning" className="w-fit text-[11px]">
                <Lock className="h-3 w-3" aria-hidden />
                {t("whatsappInbox.controlsBlockedByEnv")}
              </Badge>
            )}
          </CardContent>
        </Card>
      </Can>

      {isDisplayNameBlocked && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-warning/50 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>{t("whatsappInbox.displayNameApprovalBanner")}</span>
        </div>
      )}

      {/* Filter toolbar */}
      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              aria-label={t("whatsappInbox.searchPlaceholder")}
              placeholder={t("whatsappInbox.searchPlaceholder")}
              value={list.search}
              onChange={(e) => list.setSearch(e.target.value)}
              className="ps-9"
            />
          </div>

          <NativeSelect
            aria-label={t("common.status")}
            value={list.filters.status ?? ""}
            onChange={(e) => list.setFilter("status", e.target.value)}
            className="w-auto min-w-[160px]"
          >
            <option value="">{t("whatsappInbox.allStatuses")}</option>
            {CONVERSATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {t(`status.${st}`)}
              </option>
            ))}
          </NativeSelect>

          <DateRangePicker value={dateRange} onChange={(next) => { setDateRange(next); list.setPage(1); }} />

          <Button
            type="button"
            variant={list.filters.unreadOnly === "true" ? "default" : "outline"}
            size="sm"
            aria-pressed={list.filters.unreadOnly === "true"}
            onClick={() =>
              list.setFilter("unreadOnly", list.filters.unreadOnly === "true" ? undefined : "true")
            }
          >
            {t("whatsappInbox.unreadOnly")}
          </Button>

          {hasAnyFilter && (
            <Button type="button" variant="ghost" size="sm" onClick={handleClearFilters}>
              <X className="h-4 w-4" aria-hidden />
              {t("common.clearFilters")}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Mobile pane switcher */}
      <div className="mb-3 flex gap-2 lg:hidden" role="tablist" aria-label={t("whatsappInbox.title")}>
        <Button
          type="button"
          size="sm"
          variant={mobilePane === "list" ? "default" : "outline"}
          className="flex-1"
          onClick={() => setMobilePane("list")}
        >
          {t("whatsappInbox.mobileConversations")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mobilePane === "messages" ? "default" : "outline"}
          className="flex-1"
          disabled={!activeConversationId}
          onClick={() => setMobilePane("messages")}
        >
          {t("whatsappInbox.mobileMessages")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mobilePane === "customer" ? "default" : "outline"}
          className="flex-1"
          disabled={!activeConversationId}
          onClick={() => setMobilePane("customer")}
        >
          {t("whatsappInbox.mobileCustomer")}
        </Button>
      </div>

      {/* 3-panel Inbox grid */}
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)_300px]">
        {/* Left/Start Panel: Conversations list */}
        <Card className={cn("flex h-[680px] flex-col overflow-hidden", mobilePane !== "list" && "hidden lg:flex")}>
          <CardHeader className="flex flex-row items-center justify-between border-b border-border px-4 py-3">
            <CardTitle className="text-sm">{t("whatsappInbox.conversationsTitle")}</CardTitle>
            {listMeta && (
              <span className="text-xs text-muted-foreground tabular">
                {t("common.results", { count: f.number(listMeta.total) })}
              </span>
            )}
          </CardHeader>

          <div className="flex-1 overflow-y-auto scrollbar-thin">
            {listQuery.isLoading ? (
              <ConversationListSkeleton />
            ) : listQuery.isError ? (
              <ErrorState error={listQuery.error} onRetry={() => listQuery.refetch()} />
            ) : !conversations.length ? (
              <EmptyState
                icon={MessageCircle}
                title={t("whatsappInbox.noConversations")}
                description={t("whatsappInbox.noConversationsHint")}
              />
            ) : (
              <ul className="divide-y divide-border" role="list">
                {conversations.map((conv) => {
                  const isSelected = conv.id === activeConversationId;
                  const name = conversationDisplayName(conv.waCustomer, t("common.unknown"));
                  const phone = conversationPhone(conv.waCustomer);
                  const preview = messagePreviewText(conv.lastMessage, {
                    mediaAttached: t("whatsappInbox.mediaAttached"),
                    noTextBody: t("whatsappInbox.noTextBody"),
                  });

                  return (
                    <li key={conv.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectConversation(conv.id)}
                        aria-current={isSelected ? "true" : undefined}
                        className={cn(
                          "w-full px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                          isSelected && "bg-primary-soft/60",
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <CustomerAvatar
                            customer={{
                              fullName: name,
                              avatar: conv.waCustomer?.customer?.avatar ?? undefined,
                            }}
                            className="h-9 w-9 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-foreground">{name}</span>
                              <time dateTime={conv.lastMessageAt} className="shrink-0 text-[11px] text-muted-foreground">
                                {f.relative(conv.lastMessageAt)}
                              </time>
                            </div>
                            <p dir="ltr" className="truncate text-xs text-muted-foreground" style={{ textAlign: "start" }}>
                              {phone}
                            </p>
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {conv.lastMessage?.direction === "OUTBOUND" ? `${t("whatsappInbox.outbound")}: ` : ""}
                              {preview}
                            </p>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              <StatusBadge status={conv.status} className="text-[10px]" />
                              {conv.unreadCount > 0 && (
                                <Badge variant="default" className="text-[10px] tabular">
                                  {t("whatsappInbox.unreadCount", { count: f.number(conv.unreadCount) })}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {listMeta && listMeta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-muted-foreground">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={list.page <= 1}
                aria-label={t("common.previous")}
                onClick={() => list.setPage(Math.max(1, list.page - 1))}
              >
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
              </Button>
              <span className="tabular">{t("common.pageOf", { page: f.number(list.page), total: f.number(listMeta.totalPages) })}</span>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={list.page >= listMeta.totalPages}
                aria-label={t("common.next")}
                onClick={() => list.setPage(Math.min(listMeta.totalPages, list.page + 1))}
              >
                <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          )}
        </Card>

        {/* Center Panel: Active conversation & chronological messages */}
        <Card className={cn("flex h-[680px] flex-col overflow-hidden", mobilePane !== "messages" && "hidden lg:flex")}>
          {!activeConversationId ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                icon={MessageCircle}
                title={t("whatsappInbox.selectConversation")}
                description={t("whatsappInbox.selectConversationHint")}
              />
            </div>
          ) : (
            <>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-foreground">
                      {conversationDisplayName(selectedDetail?.waCustomer ?? selectedSummary?.waCustomer, t("common.unknown"))}
                    </h2>
                    <StatusBadge status={selectedDetail?.status ?? selectedSummary?.status} />
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span dir="ltr">{conversationPhone(selectedDetail?.waCustomer ?? selectedSummary?.waCustomer)}</span>
                    {(selectedDetail?.stage ?? selectedSummary?.stage) && (
                      <>
                        <span>·</span>
                        <span>
                          {t("whatsappInbox.stage")}: {selectedDetail?.stage ?? selectedSummary?.stage}
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span>
                      {t("whatsappInbox.messagesTotal", {
                        count: f.number(selectedDetail?.messageCount ?? selectedSummary?.messageCount ?? orderedMessages.length),
                      })}
                    </span>
                  </div>
                </div>

                {activeUnreadCount > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={markRead.isPending}
                    onClick={() => markRead.mutate(activeConversationId)}
                  >
                    <CheckCheck className="h-4 w-4" aria-hidden />
                    {t("whatsappInbox.markAsRead")}
                  </Button>
                )}
              </CardHeader>

              <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
                {messagesMeta && messagesMeta.totalPages > 1 && (
                  <div className="mb-3 flex items-center justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={messagePage >= messagesMeta.totalPages}
                      onClick={() => setMessagePage((p) => p + 1)}
                    >
                      {t("whatsappInbox.loadOlder")}
                    </Button>
                    {messagePage > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setMessagePage((p) => Math.max(1, p - 1))}
                      >
                        {t("whatsappInbox.loadNewer")}
                      </Button>
                    )}
                  </div>
                )}

                {messagesQuery.isLoading ? (
                  <MessageListSkeleton />
                ) : messagesQuery.isError ? (
                  <ErrorState error={messagesQuery.error} onRetry={() => messagesQuery.refetch()} />
                ) : !orderedMessages.length ? (
                  <EmptyState icon={MessageCircle} title={t("whatsappInbox.noMessages")} />
                ) : (
                  <ul className="space-y-3" role="list">
                    {orderedMessages.map((msg) => (
                      <MessageBubble key={msg.id} msg={msg} />
                    ))}
                  </ul>
                )}
              </div>

              {/* AI Draft & Manual Reply composer */}
              <div className="border-t border-border bg-muted/25 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="wa-reply-composer" className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    {effectiveManualSendEnabled ? (
                      <Send className="h-3.5 w-3.5 text-primary" aria-hidden />
                    ) : (
                      <Lock className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {effectiveManualSendEnabled
                      ? t("whatsappInbox.composerActiveLabel")
                      : t("whatsappInbox.composerLabel")}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {draftText && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setDraftText("");
                          setDraftMeta(null);
                          generateDraft.reset();
                        }}
                      >
                        {t("whatsappInbox.clearDraft")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={generateDraft.isPending}
                      disabled={!activeConversationId || generateDraft.isPending}
                      onClick={() => {
                        if (activeConversationId) generateDraft.mutate(activeConversationId);
                      }}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden />
                      {generateDraft.isPending ? t("whatsappInbox.generatingAiDraft") : t("whatsappInbox.generateAiDraft")}
                    </Button>
                  </div>
                </div>

                {draftMeta && (
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <Badge variant="info" className="gap-1">
                      <Sparkles className="h-3 w-3" aria-hidden />
                      {t("whatsappInbox.aiDraftBadge")}
                    </Badge>
                    {draftMeta.usedFallback && (
                      <span className="text-xs text-muted-foreground">{t("whatsappInbox.aiDraftFallbackNotice")}</span>
                    )}
                  </div>
                )}

                {generateDraft.isError && (
                  <div role="alert" className="mb-2 flex items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>{t("whatsappInbox.aiDraftError")}</span>
                  </div>
                )}

                {sendError && (
                  <div role="alert" className="mb-2 flex items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>{sendError}</span>
                  </div>
                )}

                {effectiveManualSendEnabled && isWindowExpired && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs text-foreground">
                    <span>{t("whatsappInbox.windowExpiredNotice")}</span>
                    {approvedTemplates.length > 0 && (
                      <NativeSelect
                        aria-label={t("whatsappInbox.templateModeLabel")}
                        value={selectedTemplateName}
                        onChange={(e) => setSelectedTemplateName(e.target.value)}
                        className="h-7 w-auto min-w-[180px] text-xs"
                      >
                        <option value="">{t("whatsappInbox.templateModeLabel")}</option>
                        {approvedTemplates.map((tpl) => (
                          <option key={tpl} value={tpl}>
                            {tpl}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <Textarea
                    id="wa-reply-composer"
                    rows={3}
                    dir="auto"
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder={
                      effectiveManualSendEnabled
                        ? t("whatsappInbox.composerActivePlaceholder")
                        : t("whatsappInbox.composerPlaceholder")
                    }
                    aria-describedby="wa-composer-hint"
                    className="min-h-[68px] resize-y bg-background"
                  />
                  <Button
                    type="button"
                    disabled={
                      !effectiveManualSendEnabled ||
                      !hasSendPermission ||
                      !activeConversationId ||
                      sendMessage.isPending ||
                      (isWindowExpired ? !selectedTemplateName : !draftText.trim())
                    }
                    aria-disabled={!effectiveManualSendEnabled || !hasSendPermission}
                    loading={sendMessage.isPending}
                    onClick={() => setSendConfirmOpen(true)}
                    className="shrink-0"
                  >
                    <Send className="h-4 w-4" aria-hidden />
                    {sendMessage.isPending ? t("whatsappInbox.sending") : t("common.send")}
                  </Button>
                </div>
                {(!effectiveManualSendEnabled || !hasSendPermission) && (
                  <p id="wa-composer-hint" className="mt-1.5 text-xs text-muted-foreground">
                    {!effectiveManualSendEnabled
                      ? controls?.manualSendEnabled && (!controls.envFlags.whatsappEnabled || !controls.outboundConfigured)
                        ? t("whatsappInbox.controlsBlockedByEnv")
                        : t("whatsappInbox.composerDisabledNotice")
                      : t("whatsappInbox.sendPermissionRequiredNotice")}
                  </p>
                )}
              </div>
            </>
          )}
        </Card>

        {/* Right/End Panel: Associated customer details */}
        <div className={cn("lg:h-[680px] lg:overflow-y-auto scrollbar-thin", mobilePane !== "customer" && "hidden lg:block")}>
          <CustomerPanel
            detail={selectedDetail}
            isLoading={Boolean(activeConversationId) && detailQuery.isLoading}
            isError={Boolean(activeConversationId) && detailQuery.isError}
            error={detailQuery.error}
            onRetry={() => detailQuery.refetch()}
          />
        </div>
      </div>

      {/* Explicit confirmation dialog before sending manual WhatsApp message */}
      <ConfirmDialog
        open={sendConfirmOpen}
        onOpenChange={setSendConfirmOpen}
        title={t("whatsappInbox.sendConfirmTitle")}
        description={t("whatsappInbox.sendConfirmBody")}
        confirmLabel={t("whatsappInbox.confirmAndSend")}
        destructive={false}
        onConfirm={async () => {
          if (!activeConversationId) return;
          if (isWindowExpired && selectedTemplateName) {
            await sendMessage.mutateAsync({
              id: activeConversationId,
              templateName: selectedTemplateName,
              templateLanguage: selectedDetail?.waCustomer?.locale ?? selectedSummary?.waCustomer?.locale ?? "ar",
              clientMessageId,
              confirmed: true,
            });
          } else {
            await sendMessage.mutateAsync({
              id: activeConversationId,
              text: draftText.trim(),
              clientMessageId,
              confirmed: true,
            });
          }
        }}
      >
        <div className="rounded-md border border-border bg-muted/40 p-3 text-sm whitespace-pre-wrap" dir="auto">
          {isWindowExpired && selectedTemplateName
            ? `${t("whatsappInbox.templateModeLabel")}: ${selectedTemplateName}`
            : draftText.trim()}
        </div>
      </ConfirmDialog>

      {/* Explicit confirmation dialog before enabling Gemini automatic replies */}
      <ConfirmDialog
        open={autoReplyConfirmOpen}
        onOpenChange={setAutoReplyConfirmOpen}
        title={t("whatsappInbox.autoReplyConfirmTitle")}
        description={t("whatsappInbox.autoReplyConfirmBody")}
        confirmLabel={t("common.confirm")}
        destructive={false}
        onConfirm={async () => {
          await updateControls.mutateAsync({
            autoReplyEnabled: true,
            confirmAutoReply: true,
          });
        }}
      />
    </div>
  );
}
