import { API_BASE, ApiError } from "@/lib/api-client";
import { useCustomerAuthStore } from "@/store/customer-auth-store";
import type { SuccessEnvelope } from "@/types/api";
import type {
  StorefrontChatResponse,
  StorefrontConversationState,
  StorefrontCustomer,
  StorefrontOrderSummary,
} from "@/types/storefront";

const STOREFRONT_TIMEOUT_MS = 25_000;
const RAW_NETWORK_ERR_RE = /^(load failed|failed to fetch|networkerror|the internet connection appears to be offline)/i;

async function storefrontFetch<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; lang?: "ar" | "en" } = {},
): Promise<T> {
  const token = useCustomerAuthStore.getState().accessToken;
  const url = `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  const lang = options.lang ?? "ar";
  const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), STOREFRONT_TIMEOUT_MS) : undefined;

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method ?? "GET",
      credentials: "include",
      signal: controller?.signal,
      headers: {
        Accept: "application/json",
        "Accept-Language": lang,
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "";
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAbort || RAW_NETWORK_ERR_RE.test(rawMsg) || err instanceof TypeError) {
      throw new ApiError(
        lang === "ar"
          ? "تعذر الاتصال بالخادم حالياً، يرجى المحاولة مرة أخرى."
          : "Connection timed out or failed. Please try again.",
        0,
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = json?.message ? (Array.isArray(json.message) ? json.message.join(", ") : String(json.message)) : res.statusText;
    throw new ApiError(msg || "Request failed", res.status, json?.errors);
  }
  return (json as SuccessEnvelope<T>).data;
}

export const storefrontService = {
  chat: (
    payload: {
      message: string;
      conversationId?: string;
      guestSessionId?: string;
      language?: "ar" | "en";
      clientMessageId?: string;
    },
    lang: "ar" | "en",
  ) => storefrontFetch<StorefrontChatResponse>("/storefront/chat", { method: "POST", body: payload, lang }),

  getConversation: (conversationId: string, guestSessionId: string | undefined, lang: "ar" | "en") =>
    storefrontFetch<StorefrontConversationState>(
      `/storefront/conversations/${encodeURIComponent(conversationId)}${
        guestSessionId ? `?guestSessionId=${encodeURIComponent(guestSessionId)}` : ""
      }`,
      { lang },
    ),

  getProduct: (idOrSlug: string, lang: "ar" | "en") =>
    storefrontFetch<Record<string, unknown>>(`/storefront/products/${encodeURIComponent(idOrSlug)}`, { lang }),

  getCart: (lang: "ar" | "en", conversationId?: string) =>
    storefrontFetch<{ ok: boolean; summary: StorefrontOrderSummary }>(
      `/storefront/cart${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ""}`,
      { lang },
    ),

  addToCart: (
    payload: { productId: string; variantId?: string; quantity: number; conversationId?: string },
    lang: "ar" | "en",
  ) => storefrontFetch<{ ok: boolean; summary: StorefrontOrderSummary }>("/storefront/cart/items", { method: "POST", body: payload, lang }),

  updateCartItem: (itemId: string, payload: { quantity: number; conversationId?: string }, lang: "ar" | "en") =>
    storefrontFetch<{ ok: boolean; summary: StorefrontOrderSummary }>(`/storefront/cart/items/${itemId}`, {
      method: "PUT",
      body: payload,
      lang,
    }),

  removeCartItem: (itemId: string, lang: "ar" | "en", conversationId?: string) =>
    storefrontFetch<{ ok: boolean; summary: StorefrontOrderSummary }>(
      `/storefront/cart/items/${itemId}${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ""}`,
      { method: "DELETE", lang },
    ),

  quoteOrder: (payload: Record<string, unknown>, lang: "ar" | "en") =>
    storefrontFetch<{ ok: boolean; summary: StorefrontOrderSummary }>("/storefront/orders/quote", {
      method: "POST",
      body: payload,
      lang,
    }),

  confirmOrder: (payload: { quoteHash: string; confirmed: boolean; conversationId?: string; notes?: string }, lang: "ar" | "en") =>
    storefrontFetch<{
      ok: boolean;
      errorCode?: string;
      message?: string;
      summary?: StorefrontOrderSummary;
      order?: { id: string; orderNumber: string; status: string; totalAmount: string; currency: string };
    }>("/storefront/orders/confirm", { method: "POST", body: payload, lang }),

  listOrders: (lang: "ar" | "en") =>
    storefrontFetch<{
      data: Array<{ id: string; orderNumber: string; status: string; totalAmount: string; currency: string }>;
    }>("/storefront/orders", { lang }),

  loginCustomer: (payload: { identifier: string; password: string }, lang: "ar" | "en") =>
    storefrontFetch<{ accessToken: string; customer: StorefrontCustomer }>("/auth/login", { method: "POST", body: payload, lang }),

  registerCustomer: (
    payload: { fullName: string; phone: string; password: string; city?: string },
    lang: "ar" | "en",
  ) => storefrontFetch<{ accessToken: string; customer: StorefrontCustomer }>("/auth/register", { method: "POST", body: payload, lang }),
};
