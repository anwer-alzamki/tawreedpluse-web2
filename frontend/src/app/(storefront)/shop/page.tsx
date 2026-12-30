import type { Metadata } from "next";
import { StorefrontView } from "@/features/storefront/storefront-view";

export const metadata: Metadata = {
  title: "توريد بلس · متجر المحادثة الذكي | Tawreed Plus",
  description: "تسوق وتابع طلباتك مباشرة عبر مستشار المبيعات الذكي في توريد بلس",
};

export default function StorefrontShopPage() {
  return <StorefrontView initialLang="ar" />;
}
