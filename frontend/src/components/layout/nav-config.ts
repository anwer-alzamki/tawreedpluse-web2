import {
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  FolderTree,
  LayoutDashboard,
  Megaphone,
  MessageCircle,
  Package,
  ReceiptText,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Tag,
  TicketPercent,
  Truck,
  Users,
  UserCog,
  Wallet,
  Bell,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  labelKey: string;
  icon: LucideIcon;
  permission?: string | string[];
}

export interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    labelKey: "nav.overview",
    items: [{ href: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, permission: "dashboard:view" }],
  },
  {
    labelKey: "nav.catalog",
    items: [
      { href: "/products", labelKey: "nav.products", icon: Package, permission: "products:view" },
      { href: "/categories", labelKey: "nav.categories", icon: FolderTree, permission: "categories:view" },
      { href: "/brands", labelKey: "nav.brands", icon: Tag, permission: "brands:view" },
      { href: "/inventory", labelKey: "nav.inventory", icon: Boxes, permission: "inventory:view" },
    ],
  },
  {
    labelKey: "nav.sales",
    items: [
      { href: "/orders", labelKey: "nav.orders", icon: ShoppingBag, permission: "orders:view" },
      { href: "/customers", labelKey: "nav.customers", icon: Users, permission: "customers:view" },
      { href: "/whatsapp", labelKey: "nav.whatsappInbox", icon: MessageCircle, permission: "whatsapp:view" },
      { href: "/coupons", labelKey: "nav.coupons", icon: TicketPercent, permission: "coupons:view" },
      { href: "/delivery", labelKey: "nav.delivery", icon: Truck, permission: "delivery:view" },
      { href: "/payment-methods", labelKey: "nav.paymentMethods", icon: CreditCard, permission: "payment_methods:view" },
    ],
  },
  {
    labelKey: "nav.purchasing",
    items: [
      { href: "/suppliers", labelKey: "nav.suppliers", icon: Truck, permission: "suppliers:view" },
      { href: "/purchase-orders", labelKey: "nav.purchaseOrders", icon: ClipboardList, permission: "purchases:view" },
    ],
  },
  {
    labelKey: "nav.finance",
    items: [
      { href: "/expenses", labelKey: "nav.expenses", icon: Wallet, permission: "expenses:view" },
      { href: "/reports", labelKey: "nav.reports", icon: BarChart3, permission: "reports:view" },
    ],
  },
  {
    labelKey: "nav.content",
    items: [
      { href: "/content", labelKey: "nav.content", icon: Megaphone, permission: ["content:view", "settings:view"] },
      { href: "/notifications", labelKey: "nav.notifications", icon: Bell, permission: "notifications:view" },
    ],
  },
  {
    labelKey: "nav.administration",
    items: [
      { href: "/users", labelKey: "nav.users", icon: UserCog, permission: "users:view" },
      { href: "/roles", labelKey: "nav.roles", icon: ShieldCheck, permission: "roles:view" },
      { href: "/audit-logs", labelKey: "nav.auditLogs", icon: ScrollText, permission: "audit:view" },
      { href: "/settings", labelKey: "nav.settings", icon: Settings, permission: "settings:view" },
    ],
  },
];

export const ReceiptIcon = ReceiptText;
