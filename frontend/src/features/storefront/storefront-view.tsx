"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  Loader2,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { Input } from "@/components/ui/input";
import { useCustomerAuthStore } from "@/store/customer-auth-store";
import { storefrontService } from "@/services/storefront.service";
import type {
  StorefrontChoice,
  StorefrontCreatedOrder,
  StorefrontOnboardingStage,
  StorefrontOrderSummary,
  StorefrontProductCard,
  StorefrontTurn,
} from "@/types/storefront";
import { STOREFRONT_COPY, type StorefrontLang } from "./storefront-i18n";
import {
  clampOrderQuantity,
  COUNTRY_CALLING_CODES,
  formatInternationalPhoneInput,
  formatYer,
  isValidProductImageUrl,
} from "./storefront-helpers";

function ProductThumbnail({
  src,
  alt,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
}) {
  if (isValidProductImageUrl(src)) {
    return <img src={src} alt={alt} className={cn("object-cover", className)} loading="lazy" />;
  }
  return (
    <div
      role="img"
      aria-label={alt}
      className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}
    >
      <Package className="h-7 w-7 opacity-60" aria-hidden />
    </div>
  );
}

export function StorefrontView({
  initialLang = "ar",
  initialTurns = [],
}: {
  initialLang?: StorefrontLang;
  initialTurns?: StorefrontTurn[];
}) {
  const [lang, setLang] = useState<StorefrontLang>(initialLang);
  const copy = STOREFRONT_COPY[lang];
  const {
    accessToken,
    guestSessionId,
    conversationId: persistedConversationId,
    setGuestSessionId,
    setConversationId: persistConversationId,
  } = useCustomerAuthStore();

  const [conversationId, setConversationId] = useState<string | undefined>(persistedConversationId ?? undefined);
  const [onboardingStage, setOnboardingStage] = useState<StorefrontOnboardingStage>("awaiting_customer_name");
  const [pricesUnlocked, setPricesUnlocked] = useState(false);
  const [turns, setTurns] = useState<StorefrontTurn[]>(initialTurns);
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string>>({});
  const [recentProducts, setRecentProducts] = useState<StorefrontProductCard[]>([]);
  const [orderSummary, setOrderSummary] = useState<StorefrontOrderSummary | null>(null);
  const [inputText, setInputText] = useState("");
  const [countryCode, setCountryCode] = useState("967");
  const [inlinePhoneInput, setInlinePhoneInput] = useState("");
  const [submittedPhoneTurns, setSubmittedPhoneTurns] = useState<Record<string, boolean>>({});
  const [addressCity, setAddressCity] = useState("");
  const [addressStreet, setAddressStreet] = useState("");
  const [addressLandmark, setAddressLandmark] = useState("");
  const [submittedAddressTurns, setSubmittedAddressTurns] = useState<Record<string, boolean>>({});
  const [isSending, setIsSending] = useState(false);
  const [pendingVerificationUrl, setPendingVerificationUrl] = useState<string | null>(null);
  const [pendingVerificationPhone, setPendingVerificationPhone] = useState<string | null>(null);
  const [lastFailedAttempt, setLastFailedAttempt] = useState<{ text: string; clientMessageId: string } | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Product detail bottom-sheet / modal
  const [detailProduct, setDetailProduct] = useState<StorefrontProductCard | null>(null);
  const [detailVariantId, setDetailVariantId] = useState<string | undefined>(undefined);
  const [detailQty, setDetailQty] = useState<number>(1);
  const [isMutatingOrder, setIsMutatingOrder] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns.length, isSending]);

  useEffect(() => {
    const targetId = persistedConversationId;
    if (!targetId || turns.length > 0 || (!accessToken && !guestSessionId)) return;
    let active = true;
    storefrontService
      .getConversation(targetId, guestSessionId ?? undefined, lang)
      .then((conv) => {
        if (!active) return;
        setConversationId(conv.id);
        setTurns(conv.turns ?? []);
        if (conv.recentProducts?.length) setRecentProducts(conv.recentProducts);
        if (conv.orderSummary !== undefined) setOrderSummary(conv.orderSummary);
        if (conv.onboarding?.stage) setOnboardingStage(conv.onboarding.stage);
        setPricesUnlocked(Boolean(conv.pricesUnlocked));
      })
      .catch(() => {
        if (!active) return;
        persistConversationId(null);
        setConversationId(undefined);
        setPricesUnlocked(false);
      });
    return () => {
      active = false;
    };
  }, [persistedConversationId, accessToken, guestSessionId, lang, persistConversationId, turns.length]);

  const openProductDetail = (product: StorefrontProductCard) => {
    setDetailProduct(product);
    setDetailVariantId(product.variants[0]?.id);
    setDetailQty(1);
  };

  const lastTurn = turns[turns.length - 1];
  const isPhoneInputStage =
    onboardingStage === "awaiting_returning_phone" ||
    onboardingStage === "awaiting_customer_phone" ||
    Boolean(
      lastTurn?.role === "assistant" &&
        (lastTurn.phoneRequired || lastTurn.authRequired) &&
        !submittedPhoneTurns[lastTurn.id],
    );

  const handleSendMessage = async (textOverride?: string, retryClientMessageId?: string) => {
    const rawText = (textOverride ?? inputText).trim();
    const text =
      !textOverride && isPhoneInputStage
        ? formatInternationalPhoneInput(countryCode, rawText)
        : rawText;
    if (!text || isSending) return;

    const clientMessageId =
      retryClientMessageId ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

    setErrorBanner(null);
    setLastFailedAttempt(null);
    if (!textOverride) setInputText("");

    const optimisticUser: StorefrontTurn = {
      id: `local-${Date.now()}`,
      role: "user",
      text,
      language: lang,
      createdAt: new Date().toISOString(),
    };
    setTurns((prev) => [...prev, optimisticUser]);
    setIsSending(true);

    try {
      const prevPricesUnlocked = pricesUnlocked;
      const res = await storefrontService.chat(
        {
          message: text,
          conversationId,
          guestSessionId: guestSessionId ?? undefined,
          language: lang,
          clientMessageId,
        },
        lang,
      );
      setConversationId(res.conversationId);
      persistConversationId(res.conversationId);
      const nextGuestSessionId = res.guestSessionId ?? guestSessionId ?? undefined;
      if (res.guestSessionId && res.guestSessionId !== guestSessionId) {
        setGuestSessionId(res.guestSessionId);
      }
      if (res.onboarding?.stage) {
        setOnboardingStage(res.onboarding.stage);
      }

      let resolvedPricesUnlocked = Boolean(res.pricesUnlocked);
      let resolvedRecentProducts = res.recentProducts ?? [];
      let resolvedOrderSummary = res.orderSummary;

      if (
        res.conversationId &&
        ((resolvedPricesUnlocked && !prevPricesUnlocked) ||
          (res.onboarding?.stage === "onboarding_completed" && onboardingStage !== "onboarding_completed"))
      ) {
        try {
          const freshConv = await storefrontService.getConversation(res.conversationId, nextGuestSessionId, lang);
          resolvedPricesUnlocked = Boolean(freshConv.pricesUnlocked ?? resolvedPricesUnlocked);
          if (freshConv.recentProducts?.length) {
            resolvedRecentProducts = freshConv.recentProducts;
          }
          if (freshConv.orderSummary !== undefined) {
            resolvedOrderSummary = freshConv.orderSummary;
          }
          if (freshConv.onboarding?.stage) {
            setOnboardingStage(freshConv.onboarding.stage);
          }
        } catch {
          // Non-fatal: continue with chat response payload
        }
      }

      const turnActionUrl = res.turn.actions?.find((a) => a.waUrl || a.url || a.link);
      const turnVerificationHref =
        res.turn.verificationUrl ||
        res.turn.waUrl ||
        turnActionUrl?.waUrl ||
        turnActionUrl?.url ||
        turnActionUrl?.link;
      if (turnVerificationHref) {
        setPendingVerificationUrl(turnVerificationHref);
        setPendingVerificationPhone(res.turn.verificationPhoneDisplay ?? "+1 (555) 983-8579");
      } else if (
        resolvedPricesUnlocked ||
        res.onboarding?.stage === "onboarding_completed" ||
        res.onboarding?.stage === "awaiting_customer_name"
      ) {
        setPendingVerificationUrl(null);
        setPendingVerificationPhone(null);
      }

      setPricesUnlocked(resolvedPricesUnlocked);
      if (resolvedRecentProducts.length) {
        setRecentProducts(resolvedRecentProducts);
      }
      const hasNonEmptySummary = Boolean(resolvedOrderSummary && resolvedOrderSummary.items.length > 0);
      if (res.turn.createdOrder || res.createdOrder || res.turn.orderState === "IDLE" || !hasNonEmptySummary) {
        setOrderSummary(null);
      } else if (resolvedOrderSummary !== undefined) {
        setOrderSummary(resolvedOrderSummary);
      }

      const hydratedByKey = new Map<string, StorefrontProductCard>();
      for (const item of resolvedRecentProducts) {
        if (item.productId) hydratedByKey.set(item.productId, item);
        if (item.sku) hydratedByKey.set(item.sku, item);
      }
      if (detailProduct) {
        const refreshedDetail = hydratedByKey.get(detailProduct.productId) ?? hydratedByKey.get(detailProduct.sku);
        if (refreshedDetail) setDetailProduct(refreshedDetail);
      }

      setTurns((prev) => {
        const baseTurns =
          res.turn.createdOrder || res.createdOrder || res.turn.orderState === "IDLE" || hasNonEmptySummary || resolvedOrderSummary?.items.length === 0
            ? prev.slice(0, -1).map((t) => (t.orderSummary ? { ...t, orderSummary: null } : t))
            : prev.slice(0, -1);
        const combined = [...baseTurns, optimisticUser, res.turn];
        const deduped: StorefrontTurn[] = [];
        const seenIds = new Set<string>();
        for (let i = combined.length - 1; i >= 0; i -= 1) {
          const item = combined[i];
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            deduped.unshift(item);
          }
        }
        if (!resolvedPricesUnlocked || hydratedByKey.size === 0) return deduped;
        return deduped.map((t) =>
          t.productCards?.length
            ? { ...t, productCards: t.productCards.map((pc) => hydratedByKey.get(pc.productId) ?? hydratedByKey.get(pc.sku) ?? pc) }
            : t,
        );
      });
    } catch (err) {
      setTurns((prev) => prev.filter((t) => t.id !== optimisticUser.id));
      setLastFailedAttempt({ text, clientMessageId });
      const rawMsg = err instanceof Error ? err.message.trim() : "";
      const isRawNetworkErr = /^(load failed|failed to fetch|networkerror)/i.test(rawMsg);
      setErrorBanner(rawMsg && !isRawNetworkErr ? rawMsg : copy.errorTitle);
    } finally {
      setIsSending(false);
    }
  };

  const handleChoiceSelect = (turnId: string, choice: StorefrontChoice) => {
    if (isSending || selectedChoices[turnId]) return;
    setSelectedChoices((prev) => ({ ...prev, [turnId]: choice.value }));
    void handleSendMessage(choice.value);
  };

  const handleAddProductToOrder = async (product: StorefrontProductCard, quantity: number, variantId?: string) => {
    const maxAvail = variantId
      ? product.variants.find((v) => v.id === variantId)?.availableQuantity ?? product.availableQuantity
      : product.availableQuantity;
    const validQty = clampOrderQuantity(quantity, maxAvail);

    if (!accessToken) {
      setDetailProduct(null);
      const orderMsg =
        lang === "ar"
          ? `أريد طلب ${validQty} من ${product.name}`
          : `I want to order ${validQty} of ${product.name}`;
      void handleSendMessage(orderMsg);
      return;
    }

    setIsMutatingOrder(true);
    setErrorBanner(null);
    try {
      const res = await storefrontService.addToCart(
        { productId: product.productId, variantId, quantity: validQty, conversationId },
        lang,
      );
      if (res.summary) setOrderSummary(res.summary);
      setDetailProduct(null);
      const confirmText = copy.addedConfirmation.replace("{qty}", String(validQty)).replace("{name}", product.name);
      setTurns((prev) => [
        ...prev,
        {
          id: `sys-add-${Date.now()}`,
          role: "assistant",
          text: confirmText,
          language: lang,
          orderState: "CART_BUILDING",
          actions: [
            {
              id: "add_more_items",
              label: lang === "ar" ? "إضافة منتج آخر" : "Add another item",
              value: lang === "ar" ? "إضافة منتج آخر" : "Add another item",
            },
            {
              id: "continue_checkout",
              label: lang === "ar" ? "إكمال الطلب" : "Continue checkout",
              value: lang === "ar" ? "إكمال الطلب" : "Continue checkout",
            },
          ],
          orderSummary: null,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setIsMutatingOrder(false);
    }
  };

  const handleUpdateQty = async (itemId: string, newQty: number, maxAvail: number) => {
    if (!accessToken) return;
    const validQty = clampOrderQuantity(newQty, maxAvail);
    setIsMutatingOrder(true);
    try {
      const res = await storefrontService.updateCartItem(itemId, { quantity: validQty, conversationId }, lang);
      if (res.summary) setOrderSummary(res.summary);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setIsMutatingOrder(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    if (!accessToken) return;
    setIsMutatingOrder(true);
    try {
      const res = await storefrontService.removeCartItem(itemId, lang, conversationId);
      if (res.summary) setOrderSummary(res.summary);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setIsMutatingOrder(false);
    }
  };

  const handleConfirmOrder = async (quoteHash: string) => {
    if (!accessToken) return;
    setIsMutatingOrder(true);
    setErrorBanner(null);
    try {
      const res = await storefrontService.confirmOrder({ quoteHash, confirmed: true, conversationId }, lang);
      if (res.ok && res.order) {
        setOrderSummary(null);
        void storefrontService.listOrders(lang).catch(() => undefined);
        setTurns((prev) => [
          ...prev.map((t) => (t.orderSummary ? { ...t, orderSummary: null } : t)),
          {
            id: `order-ok-${Date.now()}`,
            role: "assistant",
            text:
              lang === "ar"
                ? `تم اعتماد طلبك بنجاح! رقم الطلب: ${res.order!.orderNumber}`
                : `Your order has been confirmed! Order number: ${res.order!.orderNumber}`,
            language: lang,
            choices:
              lang === "ar"
                ? [
                    { label: "التأكد من طلبي", value: "التأكد من طلبي" },
                    { label: "إضافة طلب جديد", value: "إضافة طلب جديد" },
                  ]
                : [
                    { label: "Check My Order", value: "Check My Order" },
                    { label: "New Order", value: "New Order" },
                  ],
            createdOrder: res.order as StorefrontCreatedOrder,
            createdAt: new Date().toISOString(),
          },
        ]);
      } else if (res.summary) {
        setOrderSummary(res.summary);
        setErrorBanner(res.message || copy.errorTitle);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setIsMutatingOrder(false);
    }
  };

  return (
    <div
      dir={lang === "ar" ? "rtl" : "ltr"}
      style={{ touchAction: "manipulation", overscrollBehaviorX: "none" }}
      className="flex h-[100dvh] w-full flex-col overflow-x-hidden bg-background text-foreground"
    >
      {/* Storefront Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <ShoppingBag className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold tracking-tight">{copy.brandTitle}</h1>
            <p className="truncate text-xs text-muted-foreground">{copy.brandSubtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setLang((prev) => (prev === "ar" ? "en" : "ar"))}
            aria-label={copy.switchLang}
          >
            <Globe className="h-4 w-4" aria-hidden />
            <span>{copy.switchLang}</span>
          </Button>
        </div>
      </header>

      {/* Hybrid Body: Main Chat + Desktop Contextual Side Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* A. Main Chat Area */}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-6 scrollbar-thin">
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              {/* Welcome & Conversation Starters */}
              <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary">
                  <Sparkles className="h-4 w-4" aria-hidden />
                  <span>{copy.brandTitle}</span>
                </div>
                <p className="whitespace-pre-line text-sm leading-relaxed">{copy.welcomeMessage}</p>
                {turns.length === 0 && onboardingStage === "awaiting_customer_name" && (
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={copy.brandTitle}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSending}
                      onClick={() => void handleSendMessage(copy.welcomeReturningChoice)}
                      className="min-h-10 flex-1 basis-[calc(50%-0.25rem)] sm:flex-initial"
                    >
                      {copy.welcomeReturningChoice}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSending}
                      onClick={() => void handleSendMessage(copy.welcomeNewChoice)}
                      className="min-h-10 flex-1 basis-[calc(50%-0.25rem)] sm:flex-initial"
                    >
                      {copy.welcomeNewChoice}
                    </Button>
                  </div>
                )}
                {turns.length === 0 && onboardingStage === "onboarding_completed" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {copy.starters.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => void handleSendMessage(starter)}
                        className="rounded-full border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Conversation Turns */}
              {(() => {
                const latestCreatedIdx = turns.reduce((acc, t, idx) => (t.createdOrder ? idx : acc), -1);
                const latestSummaryTurnIdx = turns.reduce(
                  (acc, t, idx) => (t.orderSummary && t.orderSummary.items.length > 0 && idx > latestCreatedIdx ? idx : acc),
                  -1,
                );
                return turns.map((turn, turnIdx) => {
                const selectedVal = selectedChoices[turn.id];
                const showChoices =
                  turn.role === "assistant" &&
                  Array.isArray(turn.choices) &&
                  turn.choices.length >= 2 &&
                  !turn.productCards?.length &&
                  (turnIdx === turns.length - 1 || (isSending && Boolean(selectedVal)));

                return (
                  <div
                    key={turn.id}
                    className={cn("flex flex-col gap-2", turn.role === "user" ? "items-end" : "items-start")}
                  >
                    <div
                      dir={turn.language === "ar" ? "rtl" : "ltr"}
                      className={cn(
                        "max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm sm:max-w-[80%]",
                        turn.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-card text-card-foreground",
                      )}
                    >
                      <p className="whitespace-pre-line">{turn.text}</p>
                    </div>

                    {(() => {
                      const verificationAction = turn.actions?.find((a) => a.waUrl || a.url || a.link);
                      const isRetryOrPendingTurn =
                        onboardingStage === "awaiting_returning_otp" || turn.text.includes("لم تصلنا رسالة التحقق");
                      const verificationHref =
                        turn.verificationUrl ||
                        turn.waUrl ||
                        verificationAction?.waUrl ||
                        verificationAction?.url ||
                        verificationAction?.link ||
                        (isRetryOrPendingTurn ? pendingVerificationUrl : null);
                      if (turn.role !== "assistant" || !verificationHref || turnIdx !== turns.length - 1) {
                        return null;
                      }
                      const displayPhone =
                        turn.verificationPhoneDisplay ?? pendingVerificationPhone ?? "+1 (555) 983-8579";
                      return (
                        <div className="flex w-full max-w-[88%] flex-wrap gap-2 sm:max-w-[80%]">
                          <a
                            href={verificationHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          >
                            {turn.language === "ar"
                              ? `إرسال رسالة واتساب إلى ${displayPhone}`
                              : `Send WhatsApp message to ${displayPhone}`}
                          </a>
                        </div>
                      );
                    })()}

                    {!turn.orderSummary && !turn.createdOrder && turn.actions && turn.actions.length > 0 && turnIdx === turns.length - 1 && (
                      <div
                        role="group"
                        aria-label={turn.language === "ar" ? "إجراءات الطلب" : "Order actions"}
                        className="flex w-full max-w-[88%] flex-wrap gap-2 sm:max-w-[80%]"
                      >
                        {turn.actions.map((act) => {
                          const isChosen = selectedVal === act.value;
                          const isDisabled = isSending || Boolean(selectedVal);
                          return (
                            <Button
                              key={act.id || act.value}
                              type="button"
                              size="sm"
                              variant={act.id === "confirm_order" ? "default" : "outline"}
                              disabled={isDisabled}
                              aria-pressed={isChosen}
                              onClick={() => handleChoiceSelect(turn.id, { label: act.label, value: act.value })}
                              className="min-h-10 flex-1 sm:flex-initial"
                            >
                              {act.label}
                            </Button>
                          );
                        })}
                      </div>
                    )}

                    {showChoices && turn.choices && (
                      <div
                        role="group"
                        aria-label={turn.language === "ar" ? "خيارات الرد السريع" : "Quick reply choices"}
                        className="flex w-full max-w-[88%] flex-wrap gap-2 sm:max-w-[80%]"
                      >
                        {turn.choices.map((choice) => {
                          const isChosen = selectedVal === choice.value;
                          const isDisabled = isSending || Boolean(selectedVal);
                          return (
                            <Button
                              key={choice.value}
                              type="button"
                              variant={isChosen ? "default" : "outline"}
                              size="sm"
                              disabled={isDisabled}
                              aria-pressed={isChosen}
                              aria-label={choice.label}
                              onClick={() => handleChoiceSelect(turn.id, choice)}
                              className={cn(
                                "min-h-10 flex-1 basis-[calc(50%-0.25rem)] sm:flex-initial",
                                isChosen && "ring-2 ring-primary ring-offset-1",
                              )}
                            >
                              {choice.label}
                            </Button>
                          );
                        })}
                      </div>
                    )}

                  {/* Inline Phone Number Input Bar */}
                  {turn.id === lastTurn?.id &&
                    turn.role === "assistant" &&
                    (turn.phoneRequired || turn.authRequired) &&
                    !submittedPhoneTurns[turn.id] && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const formatted = formatInternationalPhoneInput(countryCode, inlinePhoneInput);
                          if (!formatted || isSending) return;
                          setSubmittedPhoneTurns((prev) => ({ ...prev, [turn.id]: true }));
                          setInlinePhoneInput("");
                          void handleSendMessage(formatted);
                        }}
                        className="flex w-full max-w-[88%] flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5 sm:max-w-[80%]"
                      >
                        <select
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value)}
                          aria-label={copy.countryCodeLabel}
                          disabled={isSending}
                          dir="ltr"
                          className="h-9 shrink-0 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          {COUNTRY_CALLING_CODES.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {lang === "ar" ? opt.labelAr : opt.labelEn}
                            </option>
                          ))}
                        </select>
                        <Input
                          type="tel"
                          inputMode="tel"
                          dir="ltr"
                          value={inlinePhoneInput}
                          onChange={(e) => setInlinePhoneInput(e.target.value)}
                          placeholder={copy.returningPhonePlaceholder}
                          aria-label={copy.returningPhonePlaceholder}
                          disabled={isSending}
                          className="h-9 min-w-[150px] flex-1"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSending || !inlinePhoneInput.trim()}
                        >
                          {copy.send}
                        </Button>
                      </form>
                    )}

                  {turn.id === lastTurn?.id &&
                    turn.role === "assistant" &&
                    turn.addressFormRequired &&
                    !submittedAddressTurns[turn.id] && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const city = addressCity.trim();
                          const street = addressStreet.trim();
                          const landmark = addressLandmark.trim();
                          if (!city || !street || !landmark || isSending) return;
                          setSubmittedAddressTurns((prev) => ({
                            ...prev,
                            [turn.id]: true,
                          }));
                          setAddressCity("");
                          setAddressStreet("");
                          setAddressLandmark("");
                          void handleSendMessage(
                            lang === "ar"
                              ? `العنوان: ${city}، ${street}، ${landmark}`
                              : `Address: ${city}, ${street}, ${landmark}`,
                          );
                        }}
                        className="mt-2.5 flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3"
                        style={{ touchAction: "manipulation" }}
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            value={addressCity}
                            onChange={(e) => setAddressCity(e.target.value)}
                            placeholder={lang === "ar" ? "المدينة" : "City"}
                            aria-label={lang === "ar" ? "المدينة" : "City"}
                            disabled={isSending}
                            style={{ fontSize: "16px" }}
                            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                          />
                          <input
                            type="text"
                            value={addressStreet}
                            onChange={(e) => setAddressStreet(e.target.value)}
                            placeholder={lang === "ar" ? "الشارع" : "Street"}
                            aria-label={lang === "ar" ? "الشارع" : "Street"}
                            disabled={isSending}
                            style={{ fontSize: "16px" }}
                            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                          />
                          <input
                            type="text"
                            value={addressLandmark}
                            onChange={(e) => setAddressLandmark(e.target.value)}
                            placeholder={lang === "ar" ? "أقرب معلم" : "Nearest landmark"}
                            aria-label={lang === "ar" ? "أقرب معلم" : "Nearest landmark"}
                            disabled={isSending}
                            style={{ fontSize: "16px" }}
                            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div className="flex justify-end">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={
                              isSending ||
                              !addressCity.trim() ||
                              !addressStreet.trim() ||
                              !addressLandmark.trim()
                            }
                          >
                            {lang === "ar" ? "اعتماد العنوان" : "Confirm address"}
                          </Button>
                        </div>
                      </form>
                    )}

                  {/* Inline Product Cards */}
                  {turn.productCards && turn.productCards.length > 0 && (
                    <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                      {turn.productCards.map((product) => (
                        <article
                          key={product.productId}
                          className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm"
                        >
                          <button
                            type="button"
                            onClick={() => openProductDetail(product)}
                            aria-label={copy.viewDetails.replace("{name}", product.name)}
                            className="group relative block h-40 w-full overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          >
                            <ProductThumbnail
                              src={product.imageUrl}
                              alt={product.name}
                              className="h-full w-full transition-transform duration-200 group-hover:scale-105"
                            />
                            <span className="sr-only">{copy.viewDetails.replace("{name}", product.name)}</span>
                          </button>

                          <div className="flex flex-1 flex-col gap-2 p-3">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="line-clamp-2 text-sm font-semibold">{product.name}</h3>
                              <Badge variant={product.inStock ? "success" : "destructive"} className="shrink-0">
                                {product.inStock ? copy.inStock : copy.outOfStock}
                              </Badge>
                            </div>
                            {product.shortDescription && (
                              <p className="line-clamp-2 text-xs text-muted-foreground">{product.shortDescription}</p>
                            )}
                            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div>
                                {pricesUnlocked && !product.priceHidden && product.finalPrice !== null ? (
                                  <p className="text-sm font-bold text-primary">
                                    {formatYer(product.finalPrice, lang)}
                                  </p>
                                ) : (
                                  <p className="text-xs font-medium text-muted-foreground">{copy.priceHiddenNotice}</p>
                                )}
                                <p className="text-[11px] text-muted-foreground">
                                  {copy.skuLabel}: {product.sku}
                                  {product.unitLabel ? ` · ${product.unitLabel}` : ""}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openProductDetail(product)}
                                >
                                  {copy.addToOrder}
                                </Button>
                              </div>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}

                  {/* Inline Order Summary Card */}
                  {turnIdx === latestSummaryTurnIdx && turn.orderSummary && turn.orderSummary.items.length > 0 && (
                    <div className="w-full space-y-2">
                      <OrderSummaryCard
                        summary={turn.orderSummary}
                        lang={lang}
                        isAwaitingConfirmation={turn.orderState === "AWAITING_CONFIRMATION"}
                        isMutating={isMutatingOrder}
                        onUpdateQty={handleUpdateQty}
                        onRemoveItem={handleRemoveItem}
                        onConfirmOrder={handleConfirmOrder}
                      />
                      {(() => {
                        const isConfirmPrompt =
                          turn.orderState === "AWAITING_CONFIRMATION" ||
                          turn.orderSummary.readyForConfirmation ||
                          copy.currentOrderTitle === "ملخص الطلب الحالي" ||
                          turn.orderSummary.items.length > 0 ||
                          /هل ترغب في تأكيد|تأكيد الطلب|confirm and submit/i.test(turn.text);
                        const resolvedActions =
                          turn.actions && turn.actions.length > 0
                            ? turn.actions
                            : isConfirmPrompt
                              ? [
                                  {
                                    id: "confirm_order",
                                    label: lang === "ar" ? "تأكيد الطلب" : "Confirm Order",
                                    value: lang === "ar" ? "تأكيد الطلب" : "Confirm Order",
                                  },
                                  {
                                    id: "edit_address",
                                    label: lang === "ar" ? "تعديل العنوان" : "Edit Address",
                                    value: lang === "ar" ? "تعديل العنوان" : "Edit Address",
                                  },
                                  {
                                    id: "change_payment",
                                    label: lang === "ar" ? "تغيير طريقة الدفع" : "Change Payment",
                                    value: lang === "ar" ? "تغيير طريقة الدفع" : "Change Payment",
                                  },
                                ]
                              : [];
                        if (!resolvedActions.length || turn.createdOrder) return null;
                        const chosenVal = selectedChoices[turn.id];
                        return (
                          <div
                            role="group"
                            aria-label={lang === "ar" ? "إجراءات تأكيد الطلب" : "Order confirmation actions"}
                            className="flex w-full flex-wrap gap-2"
                          >
                            {resolvedActions.map((act) => {
                              const isChosen = chosenVal === act.value;
                              const isDisabled = isSending || Boolean(chosenVal);
                              return (
                                <Button
                                  key={act.id || act.value}
                                  type="button"
                                  size="sm"
                                  variant={act.id === "confirm_order" ? "default" : "outline"}
                                  disabled={isDisabled}
                                  aria-pressed={isChosen}
                                  onClick={() => handleChoiceSelect(turn.id, { label: act.label, value: act.value })}
                                  className="min-h-10 flex-1 sm:flex-initial"
                                >
                                  {act.label}
                                </Button>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Confirmed Order Card */}
                  {turn.createdOrder && (
                    <div className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
                      <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" aria-hidden />
                        <span>{copy.orderConfirmedBadge}</span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-muted-foreground">{copy.orderNumberLabel}: </span>
                          <span className="font-bold">{turn.createdOrder.orderNumber}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">{copy.orderStatusLabel}: </span>
                          <span className="font-semibold">{turn.createdOrder.status}</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-muted-foreground">{copy.total}: </span>
                          <span className="font-bold text-primary">
                            {formatYer(turn.createdOrder.totalAmount, lang)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                );
              });
              })()}

              {/* Typing / Loading Indicator */}
              {isSending && (
                <div className="flex items-center gap-2 self-start rounded-2xl border border-border bg-card px-4 py-2.5 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />
                  <span>{copy.typing}</span>
                </div>
              )}

              {/* Error & Retry State */}
              {errorBanner && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                    <span>{errorBanner}</span>
                  </div>
                  {lastFailedAttempt && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleSendMessage(lastFailedAttempt.text, lastFailedAttempt.clientMessageId)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                      <span>{copy.retry}</span>
                    </Button>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Fixed Bottom Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
            className="shrink-0 border-t border-border bg-card px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
          >
            <div className="mx-auto flex max-w-3xl items-center gap-2">
              {isPhoneInputStage && (
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  aria-label={copy.countryCodeLabel}
                  disabled={isSending}
                  dir="ltr"
                  className="h-10 shrink-0 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {COUNTRY_CALLING_CODES.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {lang === "ar" ? opt.labelAr : opt.labelEn}
                    </option>
                  ))}
                </select>
              )}
              <Input
                type={isPhoneInputStage ? "tel" : "text"}
                dir={isPhoneInputStage ? "ltr" : undefined}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  isPhoneInputStage
                    ? copy.returningPhonePlaceholder
                    : copy.composerPlaceholder
                }
                aria-label={
                  isPhoneInputStage
                    ? copy.returningPhonePlaceholder
                    : copy.composerPlaceholder
                }
                disabled={isSending}
                className="flex-1"
              />
              <Button type="submit" disabled={isSending || !inputText.trim()}>
                {isSending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                <span>{copy.send}</span>
              </Button>
            </div>
          </form>
        </main>

        {/* B. Desktop Contextual Side Panel (hidden on mobile) */}
        <aside
          aria-label={copy.sidePanelTitle}
          className="hidden lg:flex lg:w-[340px] xl:w-[380px] lg:shrink-0 lg:flex-col lg:border-s lg:border-border lg:bg-muted/20"
        >
          <div className="flex-1 overflow-y-auto p-4 space-y-5 scrollbar-thin">
            <section>
              <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.currentOrderTitle}
              </h2>
              {orderSummary &&
              orderSummary.items.length > 0 &&
              !turns.some((t, idx) => {
                const latestCreatedIdx = turns.reduce((acc, x, i) => (x.createdOrder ? i : acc), -1);
                return t.orderSummary && t.orderSummary.items.length > 0 && idx > latestCreatedIdx;
              }) ? (
                <OrderSummaryCard
                  summary={orderSummary}
                  lang={lang}
                  compact
                  isMutating={isMutatingOrder}
                  onUpdateQty={handleUpdateQty}
                  onRemoveItem={handleRemoveItem}
                  onConfirmOrder={handleConfirmOrder}
                />
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-card/60 p-3 text-xs text-muted-foreground">
                  {copy.noOrderItems}
                </div>
              )}
            </section>

            <section>
              <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.recentProductsTitle}
              </h2>
              {recentProducts.length > 0 ? (
                <div className="space-y-2.5">
                  {recentProducts.map((p) => (
                    <button
                      key={p.productId}
                      type="button"
                      onClick={() => openProductDetail(p)}
                      className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-2.5 text-start transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <ProductThumbnail src={p.imageUrl} alt={p.name} className="h-12 w-12 shrink-0 rounded-lg" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold">{p.name}</p>
                        {pricesUnlocked && !p.priceHidden && p.finalPrice !== null ? (
                          <p className="text-xs font-bold text-primary">{formatYer(p.finalPrice, lang)}</p>
                        ) : (
                          <p className="text-[11px] text-muted-foreground">{copy.priceHiddenNotice}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-card/60 p-3 text-xs text-muted-foreground">
                  {copy.noRecentProducts}
                </div>
              )}
            </section>
          </div>
        </aside>
      </div>

      {/* Product Detail Bottom Sheet / Modal */}
      {detailProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="storefront-product-detail-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
        >
          <div className="w-full max-w-lg rounded-t-2xl border border-border bg-card p-4 shadow-xl sm:rounded-2xl sm:p-6">
            <div className="mb-3 flex items-start justify-between gap-2">
              <h2 id="storefront-product-detail-title" className="text-base font-bold">
                {detailProduct.name}
              </h2>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDetailProduct(null)} aria-label={copy.close}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <ProductThumbnail
              src={detailProduct.images[0] ?? detailProduct.imageUrl}
              alt={detailProduct.name}
              className="mb-3 h-52 w-full rounded-xl"
            />

            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                {pricesUnlocked && !detailProduct.priceHidden && detailProduct.finalPrice !== null ? (
                  <span className="text-lg font-bold text-primary">{formatYer(detailProduct.finalPrice, lang)}</span>
                ) : (
                  <span className="text-xs font-medium text-muted-foreground">{copy.priceHiddenNotice}</span>
                )}
                <Badge variant={detailProduct.inStock ? "success" : "destructive"}>
                  {detailProduct.inStock
                    ? copy.availableQty.replace("{qty}", String(detailProduct.availableQuantity))
                    : copy.outOfStock}
                </Badge>
              </div>
              {detailProduct.shortDescription && (
                <p className="text-xs text-muted-foreground">{detailProduct.shortDescription}</p>
              )}
              <p className="text-xs text-muted-foreground">
                {copy.skuLabel}: {detailProduct.sku}
                {detailProduct.unitLabel ? ` · ${copy.unitLabel}: ${detailProduct.unitLabel}` : ""}
              </p>

              {detailProduct.variants.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {detailProduct.variants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setDetailVariantId(v.id)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-xs font-medium",
                        detailVariantId === v.id
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-foreground",
                      )}
                    >
                      {pricesUnlocked && !detailProduct.priceHidden && v.finalPrice !== null
                        ? `${v.title} · ${formatYer(v.finalPrice, lang)}`
                        : v.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2">
                <span className="text-xs font-medium">{copy.quantityLabel}</span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="Decrease quantity"
                    onClick={() => setDetailQty((q) => clampOrderQuantity(q - 1, detailProduct.availableQuantity))}
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                  <Input
                    type="number"
                    min={1}
                    max={Math.max(1, detailProduct.availableQuantity)}
                    value={detailQty}
                    onChange={(e) => setDetailQty(clampOrderQuantity(e.target.value, detailProduct.availableQuantity))}
                    className="w-20 text-center"
                    aria-label={copy.quantityLabel}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="Increase quantity"
                    onClick={() => setDetailQty((q) => clampOrderQuantity(q + 1, detailProduct.availableQuantity))}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              </div>

              <Button
                type="button"
                className="mt-3 w-full"
                disabled={!detailProduct.inStock || isMutatingOrder || !pricesUnlocked || detailProduct.priceHidden}
                onClick={() => void handleAddProductToOrder(detailProduct, detailQty, detailVariantId)}
              >
                {!pricesUnlocked || detailProduct.priceHidden
                  ? copy.priceHiddenNotice
                  : isMutatingOrder
                    ? copy.addingToOrder
                    : copy.addToOrder}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function OrderSummaryCard({
  summary,
  lang,
  compact = false,
  isAwaitingConfirmation = false,
  isMutating,
  onUpdateQty,
  onRemoveItem,
  onConfirmOrder,
}: {
  summary: StorefrontOrderSummary;
  lang: StorefrontLang;
  compact?: boolean;
  isAwaitingConfirmation?: boolean;
  isMutating: boolean;
  onUpdateQty: (itemId: string, qty: number, maxAvail: number) => Promise<void>;
  onRemoveItem: (itemId: string) => Promise<void>;
  onConfirmOrder: (quoteHash: string) => Promise<void>;
}) {
  const copy = STOREFRONT_COPY[lang];
  const numericDelta = Math.max(
    0,
    Number(summary.total || 0) - Number(summary.subtotal || 0) + Number(summary.discountAmount || 0),
  );
  const resolvedShippingFee =
    summary.shippingFee !== null
      ? summary.shippingFee
      : numericDelta > 0
        ? String(numericDelta)
        : summary.readyForConfirmation || isAwaitingConfirmation
          ? "0.00"
          : null;
  return (
    <div className="w-full rounded-xl border border-border bg-card p-3.5 shadow-sm">
      <div className="mb-2.5 flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{copy.currentOrderTitle}</h3>
        <Badge variant="muted">{summary.itemCount}</Badge>
      </div>

      <ul className="space-y-2.5" role="list">
        {summary.items.map((item) => (
          <li key={item.itemId} className="flex items-center gap-2.5 border-b border-border/60 pb-2 last:border-b-0 last:pb-0">
            {!compact && (
              <ProductThumbnail src={item.imageUrl} alt={item.name} className="h-11 w-11 shrink-0 rounded-lg" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold">{item.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {formatYer(item.unitPrice, lang)} × {item.quantity} ={" "}
                <span className="font-semibold text-foreground">{formatYer(item.lineTotal, lang)}</span>
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isMutating || item.quantity <= 1}
                onClick={() => void onUpdateQty(item.itemId, item.quantity - 1, item.availableQuantity)}
                aria-label="Decrease item quantity"
              >
                <Minus className="h-3 w-3" aria-hidden />
              </Button>
              <span className="w-6 text-center text-xs font-medium">{item.quantity}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isMutating || item.quantity >= item.availableQuantity}
                onClick={() => void onUpdateQty(item.itemId, item.quantity + 1, item.availableQuantity)}
                aria-label="Increase item quantity"
              >
                <Plus className="h-3 w-3" aria-hidden />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isMutating}
                onClick={() => void onRemoveItem(item.itemId)}
                aria-label={copy.removeItem}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <div dir={lang === "ar" ? "rtl" : "ltr"} className="mt-3 space-y-1 border-t border-border pt-2.5 text-xs">
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{copy.subtotal}</span>
          <span className="whitespace-nowrap font-medium">{formatYer(summary.subtotal, lang)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{copy.deliveryFee}</span>
          <span className="whitespace-nowrap">
            {resolvedShippingFee !== null ? formatYer(resolvedShippingFee, lang) : copy.deliveryPending}
          </span>
        </div>
        {Number(summary.discountAmount) > 0 && (
          <div className="flex justify-between gap-2 text-emerald-600">
            <span>{copy.discount}</span>
            <span className="whitespace-nowrap">-{formatYer(summary.discountAmount, lang)}</span>
          </div>
        )}
        <div className="flex justify-between gap-2 pt-1 text-sm font-bold">
          <span>{copy.total}</span>
          <span className="shrink-0 whitespace-nowrap text-primary">{formatYer(summary.total, lang)}</span>
        </div>
      </div>

      {summary.readyForConfirmation && summary.quoteHash && (
        <Button
          type="button"
          className="mt-3 w-full"
          disabled={isMutating}
          onClick={() => void onConfirmOrder(summary.quoteHash!)}
        >
          {isMutating ? copy.confirmingOrder : copy.confirmOrder}
        </Button>
      )}
    </div>
  );
}
