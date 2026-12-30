/**
 * Single source of truth for permissions. Seeding syncs this catalogue into the
 * `permissions` table; role → permission assignments are dynamic (editable in
 * the dashboard) and the defaults below are only applied on first seed.
 */
export const PERMISSION_ACTIONS = ['view', 'create', 'update', 'delete', 'approve', 'export', 'send'] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export const PERMISSION_MODULES: Record<string, PermissionAction[]> = {
  dashboard: ['view'],
  products: ['view', 'create', 'update', 'delete', 'export'],
  categories: ['view', 'create', 'update', 'delete'],
  brands: ['view', 'create', 'update', 'delete'],
  inventory: ['view', 'create', 'update', 'export'],
  customers: ['view', 'create', 'update', 'delete', 'export'],
  orders: ['view', 'create', 'update', 'delete', 'approve', 'export'],
  payments: ['view', 'create', 'approve'],
  payment_methods: ['view', 'create', 'update', 'delete'],
  suppliers: ['view', 'create', 'update', 'delete', 'export'],
  purchases: ['view', 'create', 'update', 'approve'],
  expenses: ['view', 'create', 'update', 'delete', 'export'],
  reports: ['view', 'export'],
  coupons: ['view', 'create', 'update', 'delete'],
  content: ['view', 'create', 'update', 'delete'],
  settings: ['view', 'update'],
  delivery: ['view', 'create', 'update', 'delete'],
  currency: ['view', 'update'], // exchange-rate history / changing the SAR→YER rate (reprices SAR products)
  notifications: ['view', 'create'],
  whatsapp: ['view', 'send'],
  users: ['view', 'create', 'update', 'delete'],
  roles: ['view', 'create', 'update', 'delete'],
  audit: ['view'],
};

export const ALL_PERMISSIONS: { slug: string; module: string; action: PermissionAction }[] = Object.entries(
  PERMISSION_MODULES,
).flatMap(([module, actions]) => actions.map((action) => ({ slug: `${module}:${action}`, module, action })));

const all = (module: string) => PERMISSION_MODULES[module].map((a) => `${module}:${a}`);
const only = (module: string, ...actions: PermissionAction[]) => actions.map((a) => `${module}:${a}`);

export const SYSTEM_ROLES: { name: string; description: string; permissions: string[] | '*' }[] = [
  { name: 'SUPER_ADMIN', description: 'Full access to everything, including users, roles and permissions', permissions: '*' },
  {
    name: 'ADMIN',
    description: 'Runs daily store operations; cannot manage roles',
    permissions: ALL_PERMISSIONS.map((p) => p.slug).filter(
      (s) => !s.startsWith('roles:') && s !== 'users:delete' && s !== 'whatsapp:send',
    ),
  },
  {
    name: 'PRODUCT_MANAGER',
    description: 'Catalogue: products, categories, brands, content',
    permissions: [
      'dashboard:view',
      ...all('products'),
      ...all('categories'),
      ...all('brands'),
      ...only('inventory', 'view'),
      ...all('content'),
      ...only('coupons', 'view'),
    ],
  },
  {
    name: 'INVENTORY_MANAGER',
    description: 'Stock levels, adjustments, suppliers and purchase receipts',
    permissions: [
      'dashboard:view',
      ...only('products', 'view', 'export'),
      ...all('inventory'),
      ...only('suppliers', 'view', 'create', 'update'),
      ...only('purchases', 'view', 'create', 'update'),
    ],
  },
  {
    name: 'ORDER_MANAGER',
    description: 'Processes orders, payments and returns',
    permissions: [
      'dashboard:view',
      ...only('orders', 'view', 'update', 'approve', 'export'),
      ...only('payments', 'view', 'create'),
      ...only('customers', 'view'),
      ...only('products', 'view'),
      ...only('inventory', 'view'),
      ...only('delivery', 'view'),
      ...only('payment_methods', 'view'),
      ...only('whatsapp', 'view'),
    ],
  },
  {
    name: 'CUSTOMER_SUPPORT',
    description: 'Helps customers; views orders and customer history',
    permissions: [
      ...only('customers', 'view', 'update'),
      ...only('orders', 'view'),
      ...only('products', 'view'),
      ...only('coupons', 'view'),
      ...only('delivery', 'view'),
      ...only('payment_methods', 'view'),
      ...only('whatsapp', 'view'),
    ],
  },
  {
    name: 'ACCOUNTANT',
    description: 'Expenses, supplier payments, financial reports',
    permissions: [
      'dashboard:view',
      ...all('expenses'),
      ...all('reports'),
      ...only('payments', 'view', 'create', 'approve'),
      ...only('payment_methods', 'view'),
      ...only('orders', 'view', 'export'),
      ...only('suppliers', 'view', 'export'),
      ...only('purchases', 'view', 'approve'),
      ...only('inventory', 'view', 'export'),
    ],
  },
];
