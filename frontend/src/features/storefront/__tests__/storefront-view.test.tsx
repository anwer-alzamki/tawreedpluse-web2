import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StorefrontView } from "../storefront-view";
import {
  clampOrderQuantity,
  COUNTRY_CALLING_CODES,
  formatInternationalPhoneInput,
  formatYer,
  isValidProductImageUrl,
} from "../storefront-helpers";
import { useCustomerAuthStore } from "@/store/customer-auth-store";

describe("Storefront Conversational Commerce UI", () => {
  beforeEach(() => {
    useCustomerAuthStore.setState({ accessToken: null, customer: null, guestSessionId: null });
  });

  it("renders hybrid desktop + mobile layout in Arabic RTL by default with returning/new customer buttons and no login button", () => {
    const html = renderToStaticMarkup(<StorefrontView initialLang="ar" />);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("توريد بلس");
    expect(html).toContain("يا مرحبا بك في توريد بلس");
    expect(html).toContain("عميل حالي");
    expect(html).toContain("تسجيل عميل جديد");
    expect(html).not.toContain("أبحث عن منتجات بسعر الجملة لمتجري");
    expect(html).not.toContain("تسجيل الدخول");
    // Contextual side panel is hidden on mobile and visible on lg desktop
    expect(html).toContain("hidden lg:flex");
    expect(html).toContain("سياق المحادثة");
  });

  it("renders full English LTR layout with returning/new customer buttons and no sign-in button when initialLang is en", () => {
    const html = renderToStaticMarkup(<StorefrontView initialLang="en" />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("Tawreed Plus");
    expect(html).toContain("Welcome to Tawreed Plus");
    expect(html).toContain("Returning customer");
    expect(html).toContain("New customer");
    expect(html).not.toContain("Sign in");
    expect(html).toContain("Conversation Context");
  });

  it("defaults country calling code to Yemen (+967) and formats local/foreign numbers cleanly", () => {
    expect(COUNTRY_CALLING_CODES[0]?.code).toBe("967");
    expect(COUNTRY_CALLING_CODES[0]?.labelEn).toContain("+967");
    expect(formatInternationalPhoneInput("967", "771234567")).toBe("+967771234567");
    expect(formatInternationalPhoneInput("967", "0771234567")).toBe("+967771234567");
    expect(formatInternationalPhoneInput("967", "967771234567")).toBe("+967771234567");
    expect(formatInternationalPhoneInput("967", "+967771234567")).toBe("+967771234567");
    expect(formatInternationalPhoneInput("967", "٧٧١٢٣٤٥٦٧")).toBe("+967771234567");
    expect(formatInternationalPhoneInput("966", "0551234567")).toBe("+966551234567");
    expect(formatInternationalPhoneInput("967", "+966551234567")).toBe("+966551234567");
  });

  it("validates YER formatting, quantity clamping, and safe product image URLs", () => {
    expect(formatYer("4500.00", "en")).toBe("4,500 YER");
    expect(formatYer("4500.00", "ar")).toContain("ر.ي");

    expect(clampOrderQuantity(0, 10)).toBe(1);
    expect(clampOrderQuantity(-5, 10)).toBe(1);
    expect(clampOrderQuantity(3.9, 10)).toBe(3);
    expect(clampOrderQuantity(25, 10)).toBe(10);

    expect(isValidProductImageUrl("https://cdn.example.com/a.jpg")).toBe(true);
    expect(isValidProductImageUrl("javascript:alert(1)")).toBe(false);
    expect(isValidProductImageUrl(null)).toBe(false);
  });

  it("exposes storefrontService endpoints and keeps priceHiddenNotice out of localStorage auth state", async () => {
    const { storefrontService } = await import("@/services/storefront.service");
    const { STOREFRONT_COPY } = await import("../storefront-i18n");
    expect(typeof storefrontService.chat).toBe("function");
    expect(typeof storefrontService.addToCart).toBe("function");
    expect(typeof storefrontService.updateCartItem).toBe("function");
    expect(typeof storefrontService.removeCartItem).toBe("function");
    expect(typeof storefrontService.quoteOrder).toBe("function");
    expect(typeof storefrontService.confirmOrder).toBe("function");
    expect(STOREFRONT_COPY.ar.priceHiddenNotice).toContain("سجّل بيانات نشاطك التجاري");
    expect(STOREFRONT_COPY.en.priceHiddenNotice).toContain("Complete your business information");
    const storeState = useCustomerAuthStore.getState() as unknown as Record<string, unknown>;
    expect(storeState.pricesUnlocked).toBeUndefined();
    expect(storeState.businessQualified).toBeUndefined();
  });

  it("maps raw browser 'Load failed' errors into a localized Arabic/English message and preserves clientMessageId on chat calls", async () => {
    const { storefrontService } = await import("@/services/storefront.service");
    const originalFetch = global.fetch;

    try {
      global.fetch = jest.fn().mockRejectedValueOnce(new TypeError("Load failed")) as unknown as typeof fetch;
      await expect(
        storefrontService.chat({ message: "اقلام", language: "ar", clientMessageId: "retry-key-123456" }, "ar"),
      ).rejects.toThrow("تعذر الاتصال بالخادم حالياً، يرجى المحاولة مرة أخرى.");

      const fetchOk = jest.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { conversationId: "c1", turn: { id: "t1", role: "assistant", text: "ok" } } }),
      });
      global.fetch = fetchOk as unknown as typeof fetch;
      await storefrontService.chat({ message: "اقلام", language: "en", clientMessageId: "retry-key-123456" }, "en");
      const [, init] = fetchOk.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(String(init.body)).clientMessageId).toBe("retry-key-123456");
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("renders تأكيد الطلب action bar and numeric delivery fee on AWAITING_CONFIRMATION even when actions is empty", () => {
    const html = renderToStaticMarkup(
      <StorefrontView
        initialLang="ar"
        initialTurns={[
          {
            id: "turn-await-1",
            role: "assistant",
            text: "ملخص طلبك جاهز.\nالإجمالي النهائي: 8,000 + 25 = 8,025 ر.ي",
            language: "ar",
            orderState: "AWAITING_CONFIRMATION",
            actions: [],
            orderSummary: {
              items: [
                {
                  itemId: "it-1",
                  productId: "prod-1",
                  variantId: null,
                  name: "ورق A4",
                  variantTitle: null,
                  imageUrl: null,
                  quantity: 2,
                  unitPrice: "4000.00",
                  lineTotal: "8000.00",
                  inStock: true,
                  availableQuantity: 10,
                },
              ],
              itemCount: 2,
              subtotal: "8000.00",
              discountAmount: "0.00",
              shippingFee: null,
              taxAmount: "0.00",
              total: "8025.00",
              currency: "YER",
              deliveryMethod: "HOME_DELIVERY",
              deliveryVerified: false,
              paymentMethodName: "الكريمي",
              quoteHash: "qh-1",
              readyForConfirmation: false,
              missingFields: [],
            },
            createdOrder: null,
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );
    expect(html).toContain("ملخص الطلب الحالي");
    expect(html).toContain("تأكيد الطلب");
    expect(html).toContain("تعديل العنوان");
    expect(html).toContain("تغيير طريقة الدفع");
    expect(html).not.toContain("تُحسب عند تحديد التوصيل");
    expect(html).toContain("ر.ي");
  });

  it("renders at most one ملخص الطلب الحالي card even when earlier turns carry stale orderSummary", () => {
    const sampleSummary = {
      items: [
        {
          itemId: "it-1",
          productId: "prod-1",
          variantId: null,
          name: "ورق A4",
          variantTitle: null,
          imageUrl: null,
          quantity: 1,
          unitPrice: "8000.00",
          lineTotal: "8000.00",
          inStock: true,
          availableQuantity: 10,
        },
      ],
      itemCount: 1,
      subtotal: "8000.00",
      discountAmount: "0.00",
      shippingFee: "25.00",
      taxAmount: "0.00",
      total: "8025.00",
      currency: "YER",
      deliveryMethod: "HOME_DELIVERY",
      deliveryVerified: true,
      paymentMethodName: "الكريمي",
      quoteHash: "qh-1",
      readyForConfirmation: true,
      missingFields: [],
    };
    const html = renderToStaticMarkup(
      <StorefrontView
        initialLang="ar"
        initialTurns={[
          {
            id: "turn-old",
            role: "assistant",
            text: "ملخص قديم",
            language: "ar",
            orderState: "AWAITING_CONFIRMATION",
            orderSummary: sampleSummary,
            createdOrder: null,
            createdAt: new Date().toISOString(),
          },
          {
            id: "turn-new",
            role: "assistant",
            text: "ملخص جديد",
            language: "ar",
            orderState: "AWAITING_CONFIRMATION",
            orderSummary: sampleSummary,
            createdOrder: null,
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );
    const cardMatches = html.match(/الإجمالي النهائي:/g) ?? [];
    expect(cardMatches.length).toBe(1);
  });
});
