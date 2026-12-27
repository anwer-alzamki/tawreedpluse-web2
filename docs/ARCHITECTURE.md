# tawreedpluse.ye — Architecture

## 1. System overview

```
┌──────────────────────┐        ┌───────────────────────────────────────┐
│ Admin Dashboard      │  HTTPS │ NestJS API  (/api/v1)                 │
│ Next.js 14 (App Dir) ├───────►│  ├─ /admin/*   staff-only (JWT aud=admin, RBAC)
│ :3001                │        │  └─ /*         Flutter customer API (JWT aud=customer)
└──────────────────────┘        │                                       │
┌──────────────────────┐        │  Prisma ──► PostgreSQL 14+            │
│ Flutter mobile app   ├───────►│  Redis  ──► cache + BullMQ queues     │
└──────────────────────┘        │  Storage ─► local disk | S3-compatible│
                                │  FCM     ─► push notifications        │
                                └───────────────────────────────────────┘
```

* **Two principal types.** Staff (`users`) and shoppers (`customers`) live in separate tables, use separate login
  endpoints, and carry a different JWT `aud` claim (`tawreed-admin` / `tawreed-customer`, with legacy compatibility during migration). A customer token can never
  satisfy the admin guard and vice-versa.
* **Admin endpoints live under `/api/v1/admin`.** Every one requires an admin token plus a permission
  (`@RequirePermissions('products:update')`). `SUPER_ADMIN` holds every permission.
* **Redis is optional in development.** If `REDIS_URL` is unset, the cache falls back to in-memory and queue jobs
  run in-process. Docker Compose always provides Redis.

## 2. Backend module dependencies

```
common (guards, filters, interceptors, decorators, money utils)
config  database(PrismaService, global)
infrastructure: cache · queue(BullMQ) · storage · mail · push(FCM)
                         ▲
audit-logs ◄── every admin mutation (AuditInterceptor)
auth ──► users / customers / refresh tokens
roles, permissions ──► users
categories, brands ──► products ──► inventory (InventoryService = single writer of stock)
suppliers ──► purchases ──► inventory (receipts, weighted-average cost)
customers ──► cart, wishlist, addresses
coupons ──► orders ──► inventory (reserve / deduct / release), payments, notifications
expenses ──► analytics / reports ◄── orders, purchases, inventory
banners, app-content (home sections, FAQ, settings, campaigns) ──► notifications
```

`InventoryService` is the only code path that changes `stockQuantity` / `reservedQuantity`. It locks rows with
`SELECT … FOR UPDATE` inside the caller's transaction (lock order is sorted by id to avoid deadlocks) and writes one
`stock_movements` row per change of on-hand stock.

## 3. ERD (core relations)

```mermaid
erDiagram
  User ||--o{ UserRole : has
  Role ||--o{ UserRole : grants
  Role ||--o{ RolePermission : has
  Permission ||--o{ RolePermission : in
  User ||--o{ AuditLog : writes
  Category ||--o{ Category : parent
  Category ||--o{ Product : contains
  Brand ||--o{ Product : makes
  Product ||--o{ ProductImage : has
  Product ||--o{ ProductVariant : has
  Product ||--o{ StockMovement : ledger
  ProductVariant ||--o{ StockMovement : ledger
  Product ||--o{ ProductPriceHistory : tracks
  Customer ||--o{ CustomerAddress : has
  Customer ||--o{ CartItem : has
  Customer ||--o{ WishlistItem : has
  Customer ||--o{ Order : places
  Customer ||--o{ DeviceToken : registers
  Order ||--|{ OrderItem : contains
  Order ||--o{ Payment : has
  Order ||--o{ OrderStatusHistory : logs
  Order ||--o| CouponUsage : uses
  Coupon ||--o{ CouponUsage : redeemed
  Supplier ||--o{ PurchaseOrder : receives
  PurchaseOrder ||--|{ PurchaseOrderItem : contains
  Supplier ||--o{ SupplierPayment : paid
  ExpenseCategory ||--o{ Expense : groups
  Coupon ||--o{ Campaign : promotes
```

The full schema is in `backend/prisma/schema.prisma`. The `Inventory` table from the brief is represented by the
`stockQuantity` / `reservedQuantity` columns on `products` and `product_variants` together with the immutable
`stock_movements` ledger. That avoids a second copy of stock that could drift out of sync.

## 4. Business rules

### Order lifecycle & stock

| Transition | Stock effect | Other effects |
|---|---|---|
| (create) → `PENDING` | **reserve** (`reserved += q`, requires `stock - reserved ≥ q`) | coupon usage recorded, `orderCount++`, admin `NEW_ORDER` notification |
| `PENDING → CONFIRMED` | **deduct** (`stock -= q`, `reserved -= q`, ledger `SALE_DEDUCTION`) | |
| `CONFIRMED → PROCESSING → SHIPPED` | – | `shippedAt`, optional tracking number |
| `SHIPPED → DELIVERED` | – | COD orders get an automatic payment record; `totalSpend += total`; `soldCount += q` |
| `PENDING → CANCELLED` | release reservation | coupon usage reverted, `orderCount--` |
| `CONFIRMED/PROCESSING → CANCELLED` | restock (`CANCELLATION_RESTOCK`) | refund of any paid amount must be recorded |
| `SHIPPED/DELIVERED → RETURNED` | restock (`RETURN_RESTOCK`) unless `restock=false` (damaged) | `totalSpend -= total` when it was delivered |

Every transition writes `order_status_history` and sends the customer an `ORDER_STATUS` notification (stored, plus
FCM push when the customer has device tokens). Customers may cancel their own orders only while they are `PENDING` or `CONFIRMED`.

### Pricing (all `Prisma.Decimal`, rounded half-up to 2 dp)

```
unitPrice   = (discountPrice ?? sellingPrice) + variant.additionalPrice
subtotal    = Σ unitPrice × qty
discount    = coupon: PERCENTAGE → min(subtotal × v/100, maxDiscount) ; FIXED → min(v, subtotal)
shipping    = (subtotal − discount) ≥ freeShippingThreshold ? 0 : defaultShippingFee     (STORE setting)
tax (VAT)   = (subtotal − discount + shipping) × taxRatePercent/100
total       = subtotal − discount + shipping + tax
```

### Accounting definitions (reports & dashboard)

* **Recognised sales** are orders that were `DELIVERED` in the period and are not `RETURNED`.
* **Net sales** = Σ(subtotal − discount). **Shipping income** = Σ shippingFee. **VAT collected** is a liability and is
  **excluded** from revenue.
* **Revenue** = net sales + shipping income.
* **COGS** = Σ(orderItem.costPrice × qty), using the unit cost snapshotted when the order was placed. Product cost is a weighted average,
  updated whenever a purchase order is received.
* **Gross profit** = revenue − COGS.
* **Operating expenses** = Σ expenses in the period, excluding categories flagged `excludeFromPnl` (resale-stock
  purchases, which reach P&L through COGS).
* **Net profit** = gross profit − operating expenses.
* **Supplier payables.** A purchase order becomes a liability when goods are *received* (`receivedAmount`). It is settled by
  `supplier_payments`, so outstanding = received − paid. Neither POs nor supplier payments count as expenses.

## 5. API conventions

* Base path `/api/v1`. Swagger UI at `/api/docs`, OpenAPI JSON at `/api/docs-json`.
* Success envelope: `{ success: true, statusCode, message, data, meta? }`.
  Paginated lists return `meta = { page, limit, total, totalPages }`.
* Error envelope: `{ success: false, statusCode, message, errors?, path, timestamp }`. Validation errors list
  field messages in `errors`.
* Query conventions for lists: `page` (1), `limit` (20, max 100), `search`, `sortBy`, `sortOrder` (`asc|desc`), plus
  module filters.
* Money is serialised as **decimal strings** (`"149.00"`) to keep full precision in Dart/JS.
* Request bodies use the same field names as the Prisma model fields.
* Bilingual fields come in `En`/`Ar` pairs (`nameEn`, `nameAr`). The mobile API also honours `Accept-Language: ar|en`
  and adds resolved `name` / `description` fields.

## 6. Endpoint catalogue

### Admin (`/api/v1/admin`, staff JWT + permission)

| Area | Endpoints |
|---|---|
| Auth | `POST auth/login` · `POST auth/refresh` · `POST auth/logout` · `GET auth/me` · `PUT auth/me` · `PUT auth/me/password` (the refresh token is an httpOnly cookie, and is also accepted in the body) |
| Users | `GET/POST users` · `GET/PUT/DELETE users/:id` · `PATCH users/:id/status` · `PUT users/:id/roles` |
| Roles | `GET/POST roles` · `GET/PUT/DELETE roles/:id` · `PUT roles/:id/permissions` · `GET permissions` |
| Categories | `GET categories` (`?tree=true`) · `POST` · `GET/PUT/DELETE categories/:id` · `PUT categories/reorder` |
| Brands | `GET/POST brands` · `GET/PUT/DELETE brands/:id` |
| Products | `GET products` · `POST` · `GET/PUT/DELETE products/:id` · `POST products/bulk` · `GET products/export?format=csv|xlsx` · `POST products/import` · `GET products/import/template` · `POST products/:id/images` (multipart `files[]`) · `PATCH products/:id/images/:imageId` · `DELETE products/:id/images/:imageId` · `PUT products/:id/images/reorder` · `POST products/:id/variants` · `PUT/DELETE products/:id/variants/:variantId` · `GET products/:id/price-history` · `GET products/:id/stock-movements` |
| Inventory | `GET inventory/stock` · `GET inventory/movements` · `POST inventory/adjustments` · `GET inventory/alerts` · `GET inventory/summary` · `GET inventory/export` |
| Customers | `GET customers` · `GET/PUT/DELETE customers/:id` · `PATCH customers/:id/status` · `GET customers/:id/orders` · `GET/POST customers/:id/notes` · `GET customers/export` |
| Orders | `GET orders` · `GET orders/:id` · `PATCH orders/:id/status` · `POST orders/:id/cancel` · `POST orders/:id/payments` · `POST orders/:id/refunds` · `PUT orders/:id/notes` · `GET orders/:id/invoice` · `GET orders/export` |
| Suppliers | `GET/POST suppliers` · `GET/PUT/DELETE suppliers/:id` · `GET/POST suppliers/:id/payments` · `GET suppliers/report` |
| Purchases | `GET/POST purchase-orders` · `GET/PUT purchase-orders/:id` · `POST purchase-orders/:id/approve` · `POST purchase-orders/:id/receive` · `POST purchase-orders/:id/cancel` |
| Expenses | `GET/POST expenses` · `GET/PUT/DELETE expenses/:id` · `GET expenses/export` · `GET/POST expense-categories` · `PUT/DELETE expense-categories/:id` |
| Coupons | `GET/POST coupons` · `GET/PUT/DELETE coupons/:id` · `GET coupons/:id/usages` · `POST coupons/preview` (code + subtotal → discount, per-customer limit not checked) |
| Content | `GET/POST banners` · `PUT/DELETE banners/:id` · `PUT banners/reorder` · `GET/POST home-sections` · `PUT/DELETE home-sections/:id` · `PUT home-sections/reorder` · `GET/POST faqs` · `PUT/DELETE faqs/:id` · `PUT faqs/reorder` · `GET settings` · `GET/PUT settings/:key` · `GET/POST campaigns` · `PUT/DELETE campaigns/:id` · `POST campaigns/:id/send` |
| Notifications | `GET notifications` · `GET notifications/unread-count` · `PATCH notifications/:id/read` · `POST notifications/read-all` · `POST notifications/push` |
| Analytics | `GET analytics/overview` · `GET analytics/revenue?granularity=day|week|month|year` · `GET analytics/top-products` · `GET analytics/top-categories` · `GET analytics/customers` · `GET analytics/orders` · `GET analytics/inventory` · `GET analytics/recent` |
| Reports | `GET reports/profit-loss` · `GET reports/expenses` · `GET reports/sales` · `GET reports/:report/export` (report = profit-loss, expenses or sales; format = csv or xlsx) |
| Audit | `GET audit-logs` |
| Uploads | `POST uploads` (multipart `file`, `?folder=`) → `{ url, key }` |

### Flutter customer API (`/api/v1`)

The endpoints listed in the brief, implemented as specified:

`auth/register|login|refresh|logout|forgot-password|reset-password|me` · `products`, `products/:id`,
`products/featured|best-sellers|new-arrivals|search` · `categories`, `categories/:id` · `brands`, `brands/:id` ·
`customers/profile` (GET/PUT), `customers/addresses` (CRUD) · `cart`, `cart/items` (POST/PUT/DELETE) · `orders`
(POST/GET), `orders/:id`, `orders/:id/cancel` · `wishlist` (GET/POST/DELETE `:productId`) · `coupons/validate` ·
`app/home|banners|settings`.

**Documented additions.** The brief needs these for push notifications and the content screens, but doesn't name them:
`POST notifications/device-token`, `DELETE notifications/device-token`, `GET notifications`,
`PATCH notifications/:id/read`, `GET app/faqs`, `GET app/pages/:key` (`TERMS` | `PRIVACY_POLICY`),
`PUT customers/password`, `DELETE cart` (clear).

## 7. Security

* Passwords are hashed with bcrypt (cost 12). Hashes are never selected into API responses.
* Access JWT lifetime is 15 min. Refresh tokens are opaque 48-byte values stored as SHA-256 hashes with a 30-day lifetime. They rotate on every use, and
  re-using a rotated token revokes the whole family (token-theft detection). Logout revokes the token, and a password change or
  reset revokes every session.
* Throttling: 120 req/min globally, 10/min on login, register, forgot-password and reset.
* Helmet, strict CORS allow-list, global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`).
* Uploads check MIME type by magic bytes (JPEG/PNG/WebP/GIF/PDF), enforce a size limit, and get random file names.
* An audit interceptor records every admin `POST/PUT/PATCH/DELETE` (secrets redacted). Logins and failed logins are
  recorded explicitly.
* Customers can only read or change their own resources (ownership is checked in every query).
