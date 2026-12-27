/** Default categories (see docs/ARCHITECTURE.md: purchases reach P&L through COGS). */
export const DEFAULT_EXPENSE_CATEGORIES = [
  { code: 'PURCHASES', nameEn: 'Product Purchases', nameAr: 'مشتريات المنتجات', excludeFromPnl: true, sortOrder: 1 },
  { code: 'SHIPPING', nameEn: 'Shipping', nameAr: 'الشحن', excludeFromPnl: false, sortOrder: 2 },
  { code: 'PACKAGING', nameEn: 'Packaging', nameAr: 'التغليف', excludeFromPnl: false, sortOrder: 3 },
  { code: 'MARKETING', nameEn: 'Marketing', nameAr: 'التسويق', excludeFromPnl: false, sortOrder: 4 },
  { code: 'SALARIES', nameEn: 'Salaries', nameAr: 'الرواتب', excludeFromPnl: false, sortOrder: 5 },
  { code: 'RENT', nameEn: 'Rent', nameAr: 'الإيجار', excludeFromPnl: false, sortOrder: 6 },
  { code: 'UTILITIES', nameEn: 'Utilities', nameAr: 'المرافق', excludeFromPnl: false, sortOrder: 7 },
  { code: 'OTHER', nameEn: 'Other', nameAr: 'أخرى', excludeFromPnl: false, sortOrder: 99 },
];
