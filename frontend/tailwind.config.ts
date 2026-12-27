import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  darkMode: "class",
  theme: {
    container: { center: true, padding: "1rem" },
    extend: {
      colors: {
        // Raw SHELY brand tokens (fixed, theme-independent)
        shely: {
          primary: "#E98BAF",
          deep: "#D96B96",
          soft: "#FCE8EF",
          bg: "#FFF7FA",
          white: "#FFFFFF",
          text: "#30252B",
          muted: "#8B7B83",
          border: "#F1DCE4",
          success: "#36A779",
          warning: "#E9A23B",
          error: "#DC5B68",
        },
        // Semantic, theme-aware tokens (light/dark via CSS variables)
        background: token("background"),
        foreground: token("foreground"),
        card: { DEFAULT: token("card"), foreground: token("foreground") },
        popover: { DEFAULT: token("card"), foreground: token("foreground") },
        muted: { DEFAULT: token("muted"), foreground: token("muted-foreground") },
        accent: { DEFAULT: token("accent"), foreground: token("accent-foreground") },
        primary: { DEFAULT: token("primary"), foreground: token("primary-foreground"), soft: token("primary-soft") },
        border: token("border"),
        input: token("border"),
        ring: token("ring"),
        success: { DEFAULT: token("success"), soft: token("success-soft") },
        warning: { DEFAULT: token("warning"), soft: token("warning-soft") },
        destructive: { DEFAULT: token("destructive"), foreground: "#FFFFFF", soft: token("destructive-soft") },
        sidebar: token("sidebar"),
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "Georgia", "serif"],
        arabic: ["var(--font-arabic)", "var(--font-arabic-latin)", "system-ui", "sans-serif"],
      },
      boxShadow: {
        soft: "0 4px 20px -2px rgba(233, 139, 175, 0.12)",
        card: "0 2px 12px rgba(48, 37, 43, 0.04)",
        elevated: "0 10px 30px -5px rgba(217, 107, 150, 0.15)",
      },
      borderRadius: {
        card: "16px",
        btn: "12px",
        lg: "14px",
        md: "10px",
        sm: "8px",
      },
      keyframes: {
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [animate],
};
export default config;
