import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StorefrontView } from "../storefront-view";
import { clampOrderQuantity, formatYer, isValidProductImageUrl } from "../storefront-helpers";
import { useCustomerAuthStore } from "@/store/customer-auth-store";

describe("Storefront Conversational Commerce UI", () => {
  beforeEach(() => {
    useCustomerAuthStore.setState({ accessToken: null, customer: null, guestSessionId: null });
  });

  it("renders hybrid desktop + mobile layout in Arabic RTL by default with YER welcome and starters", () => {
    const html = renderToStaticMarkup(<StorefrontView initialLang="ar" />);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("توريد بلس");
    expect(html).toContain("يا مرحبا بك في توريد بلس");
    expect(html).toContain("أبحث عن منتجات بسعر الجملة لمتجري");
    // Contextual side panel is hidden on mobile and visible on lg desktop
    expect(html).toContain("hidden lg:flex");
    expect(html).toContain("سياق المحادثة");
  });

  it("renders full English LTR layout when initialLang is en", () => {
    const html = renderToStaticMarkup(<StorefrontView initialLang="en" />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("Tawreed Plus");
    expect(html).toContain("Welcome to Tawreed Plus");
    expect(html).toContain("Conversation Context");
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

  it("exposes storefrontService endpoints for chat, cart mutations, quote, and order confirmation", async () => {
    const { storefrontService } = await import("@/services/storefront.service");
    expect(typeof storefrontService.chat).toBe("function");
    expect(typeof storefrontService.addToCart).toBe("function");
    expect(typeof storefrontService.updateCartItem).toBe("function");
    expect(typeof storefrontService.removeCartItem).toBe("function");
    expect(typeof storefrontService.quoteOrder).toBe("function");
    expect(typeof storefrontService.confirmOrder).toBe("function");
  });
});
