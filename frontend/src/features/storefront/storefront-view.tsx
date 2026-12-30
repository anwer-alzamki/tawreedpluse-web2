"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  Loader2,
  LogIn,
  LogOut,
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
  StorefrontCreatedOrder,
  StorefrontOnboardingStage,
  StorefrontOrderSummary,
  StorefrontProductCard,
  StorefrontTurn,
} from "@/types/storefront";
import { STOREFRONT_COPY, type StorefrontLang } from "./storefront-i18n";
import { clampOrderQuantity, formatYer, isValidProductImageUrl } from "./storefront-helpers";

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

export function StorefrontView({ initialLang = "ar" }: { initialLang?: StorefrontLang }) {
  const [lang, setLang] = useState<StorefrontLang>(initialLang);
  const copy = STOREFRONT_COPY[lang];
  const {
    accessToken,
    customer,
    guestSessionId,
    conversationId: persistedConversationId,
    setCustomerSession,
    setGuestSessionId,
    setConversationId: persistConversationId,
    clearCustomerSession,
  } = useCustomerAuthStore();

  const [conversationId, setConversationId] = useState<string | undefined>(persistedConversationId ?? undefined);
  const [onboardingStage, setOnboardingStage] = useState<StorefrontOnboardingStage>("awaiting_customer_name");
  const [pricesUnlocked, setPricesUnlocked] = useState(false);
  const [turns, setTurns] = useState<StorefrontTurn[]>([]);
  const [recentProducts, setRecentProducts] = useState<StorefrontProductCard[]>([]);
  const [orderSummary, setOrderSummary] = useState<StorefrontOrderSummary | null>(null);
  const [inputText, setInputText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Product detail bottom-sheet / modal
  const [detailProduct, setDetailProduct] = useState<StorefrontProductCard | null>(null);
  const [detailVariantId, setDetailVariantId] = useState<string | undefined>(undefined);
  const [detailQty, setDetailQty] = useState<number>(1);
  const [isMutatingOrder, setIsMutatingOrder] = useState(false);

  // Customer auth modal
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState<"login" | "register">("login");
  const [authIdentifier, setAuthIdentifier] = useState("");
  const [authFullName, setAuthFullName] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authCity, setAuthCity] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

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

  const handleSendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? inputText).trim();
    if (!text || isSending) return;

    setErrorBanner(null);
    setLastFailedMessage(null);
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
      const res = await storefrontService.chat(
        {
          message: text,
          conversationId,
          guestSessionId: guestSessionId ?? undefined,
          language: lang,
        },
        lang,
      );
      setConversationId(res.conversationId);
      persistConversationId(res.conversationId);
      if (res.guestSessionId && res.guestSessionId !== guestSessionId) {
        setGuestSessionId(res.guestSessionId);
      }
      if (res.onboarding?.stage) {
        setOnboardingStage(res.onboarding.stage);
      }
      setPricesUnlocked(Boolean(res.pricesUnlocked));
      setTurns((prev) => [...prev.slice(0, -1), optimisticUser, res.turn]);
      if (res.recentProducts?.length) setRecentProducts(res.recentProducts);
      if (res.orderSummary !== undefined) setOrderSummary(res.orderSummary);
      if (res.turn.authRequired && !accessToken) {
        setAuthModalOpen(true);
      }
    } catch (err) {
      setTurns((prev) => prev.filter((t) => t.id !== optimisticUser.id));
      setLastFailedMessage(text);
      setErrorBanner(err instanceof Error && err.message ? err.message : copy.errorTitle);
    } finally {
      setIsSending(false);
    }
  };

  const handleAddProductToOrder = async (product: StorefrontProductCard, quantity: number, variantId?: string) => {
    if (!accessToken) {
      setAuthModalOpen(true);
      return;
    }
    const maxAvail = variantId
      ? product.variants.find((v) => v.id === variantId)?.availableQuantity ?? product.availableQuantity
      : product.availableQuantity;
    const validQty = clampOrderQuantity(quantity, maxAvail);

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
          orderSummary: res.summary ?? null,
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
    if (!accessToken) {
      setAuthModalOpen(true);
      return;
    }
    setIsMutatingOrder(true);
    setErrorBanner(null);
    try {
      const res = await storefrontService.confirmOrder({ quoteHash, confirmed: true, conversationId }, lang);
      if (res.ok && res.order) {
        setOrderSummary(null);
        setTurns((prev) => [
          ...prev,
          {
            id: `order-ok-${Date.now()}`,
            role: "assistant",
            text:
              lang === "ar"
                ? `تم تأكيد طلبك بنجاح! رقم الطلب: ${res.order!.orderNumber}`
                : `Your order has been confirmed! Order number: ${res.order!.orderNumber}`,
            language: lang,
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

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsAuthenticating(true);
    try {
      const result =
        authTab === "login"
          ? await storefrontService.loginCustomer({ identifier: authIdentifier.trim(), password: authPassword }, lang)
          : await storefrontService.registerCustomer(
              {
                fullName: authFullName.trim(),
                phone: authPhone.trim(),
                password: authPassword,
                ...(authCity.trim() ? { city: authCity.trim() } : {}),
              },
              lang,
            );
      setCustomerSession(result.accessToken, result.customer);
      setAuthModalOpen(false);
      setAuthPassword("");
      const cartRes = await storefrontService.getCart(lang, conversationId).catch(() => null);
      if (cartRes?.summary) setOrderSummary(cartRes.summary);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setIsAuthenticating(false);
    }
  };

  return (
    <div
      dir={lang === "ar" ? "rtl" : "ltr"}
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
          {customer ? (
            <div className="flex items-center gap-2">
              <span className="hidden text-xs font-medium sm:inline">{customer.fullName}</span>
              <Button type="button" variant="outline" size="sm" onClick={clearCustomerSession}>
                <LogOut className="h-3.5 w-3.5" aria-hidden />
                <span className="hidden sm:inline">{copy.signOut}</span>
              </Button>
            </div>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setAuthModalOpen(true)}>
              <LogIn className="h-3.5 w-3.5" aria-hidden />
              <span>{copy.signIn}</span>
            </Button>
          )}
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
              {turns.map((turn) => (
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
                  {turn.orderSummary && turn.orderSummary.items.length > 0 && (
                    <OrderSummaryCard
                      summary={turn.orderSummary}
                      lang={lang}
                      isMutating={isMutatingOrder}
                      onUpdateQty={handleUpdateQty}
                      onRemoveItem={handleRemoveItem}
                      onConfirmOrder={handleConfirmOrder}
                    />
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
              ))}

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
                  {lastFailedMessage && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleSendMessage(lastFailedMessage)}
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
              <Input
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={copy.composerPlaceholder}
                aria-label={copy.composerPlaceholder}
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
              {orderSummary && orderSummary.items.length > 0 ? (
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

      {/* Customer Sign-In / Register Modal */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="storefront-auth-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <h2 id="storefront-auth-title" className="text-base font-bold">
                  {copy.signInPromptTitle}
                </h2>
                <p className="text-xs text-muted-foreground">{copy.signInPromptDesc}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setAuthModalOpen(false)} aria-label={copy.close}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <div className="mb-3 flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={authTab === "login" ? "default" : "outline"}
                onClick={() => setAuthTab("login")}
              >
                {copy.loginTab}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={authTab === "register" ? "default" : "outline"}
                onClick={() => setAuthTab("register")}
              >
                {copy.registerTab}
              </Button>
            </div>

            {authError && (
              <div role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                {authError}
              </div>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authTab === "login" ? (
                <Input
                  value={authIdentifier}
                  onChange={(e) => setAuthIdentifier(e.target.value)}
                  placeholder={copy.phoneOrEmailLabel}
                  required
                />
              ) : (
                <>
                  <Input
                    value={authFullName}
                    onChange={(e) => setAuthFullName(e.target.value)}
                    placeholder={copy.fullNameLabel}
                    required
                  />
                  <Input
                    value={authPhone}
                    onChange={(e) => setAuthPhone(e.target.value)}
                    placeholder={copy.phoneLabel}
                    required
                  />
                  <Input
                    value={authCity}
                    onChange={(e) => setAuthCity(e.target.value)}
                    placeholder={copy.cityLabel}
                  />
                </>
              )}
              <Input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder={copy.passwordLabel}
                required
              />
              <Button type="submit" className="w-full" disabled={isAuthenticating}>
                {isAuthenticating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                <span>{authTab === "login" ? copy.submitLogin : copy.submitRegister}</span>
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function OrderSummaryCard({
  summary,
  lang,
  compact = false,
  isMutating,
  onUpdateQty,
  onRemoveItem,
  onConfirmOrder,
}: {
  summary: StorefrontOrderSummary;
  lang: StorefrontLang;
  compact?: boolean;
  isMutating: boolean;
  onUpdateQty: (itemId: string, qty: number, maxAvail: number) => Promise<void>;
  onRemoveItem: (itemId: string) => Promise<void>;
  onConfirmOrder: (quoteHash: string) => Promise<void>;
}) {
  const copy = STOREFRONT_COPY[lang];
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

      <div className="mt-3 space-y-1 border-t border-border pt-2.5 text-xs">
        <div className="flex justify-between">
          <span className="text-muted-foreground">{copy.subtotal}</span>
          <span className="font-medium">{formatYer(summary.subtotal, lang)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">{copy.deliveryFee}</span>
          <span>
            {summary.deliveryVerified && summary.shippingFee !== null
              ? formatYer(summary.shippingFee, lang)
              : copy.deliveryPending}
          </span>
        </div>
        {Number(summary.discountAmount) > 0 && (
          <div className="flex justify-between text-emerald-600">
            <span>{copy.discount}</span>
            <span>-{formatYer(summary.discountAmount, lang)}</span>
          </div>
        )}
        <div className="flex justify-between pt-1 text-sm font-bold">
          <span>{copy.total}</span>
          <span className="text-primary">{formatYer(summary.total, lang)}</span>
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
