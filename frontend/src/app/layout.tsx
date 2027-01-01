import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import { Providers } from "@/components/layout/providers";
import { LOCALE_COOKIE, THEME_COOKIE, type Locale, type Theme } from "@/store/preferences-store";
import "./globals.css";

const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  variable: "--font-sans",
  weight: "100 900",
  display: "swap",
});
const playfair = localFont({
  src: "./fonts/playfair-display-latin-wght-normal.woff2",
  variable: "--font-display",
  weight: "400 900",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});
const cairoArabic = localFont({
  src: "./fonts/cairo-arabic-wght-normal.woff2",
  variable: "--font-arabic",
  weight: "200 1000",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC",
    },
  ],
});
const cairoLatin = localFont({
  src: "./fonts/cairo-latin-wght-normal.woff2",
  variable: "--font-arabic-latin",
  weight: "200 1000",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "tawreedpluse.ye Admin", template: "%s · tawreedpluse.ye Admin" },
  description: "tawreedpluse.ye store management dashboard",
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F4FBF8" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1A16" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const store = cookies();
  const locale: Locale = store.get(LOCALE_COOKIE)?.value === "ar" ? "ar" : "en";
  const theme: Theme = store.get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={`${inter.variable} ${playfair.variable} ${cairoArabic.variable} ${cairoLatin.variable} ${theme === "dark" ? "dark" : ""}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen font-sans">
        <Providers locale={locale} theme={theme}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
