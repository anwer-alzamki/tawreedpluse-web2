# Dynamic Payment Methods API & Flutter Integration Contract

Backend support for **fully dynamic, Admin-managed payment methods** (banks, electronic wallets, money transfer companies, cash methods, cards, and custom methods) in the SHELY NestJS + Prisma + PostgreSQL API.

All endpoints use `/api/v1`, the `{ success, statusCode, message, data, meta? }` envelope, YER base currency (decimal strings such as `"250.00"`), and `Accept-Language: ar|en` (default `ar`).

---

## 1. Customer & Public Endpoints (Flutter App)

Flutter must **never** hardcode banks, wallets, money transfer companies, or payment providers. Always fetch available methods from the backend.

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /payment-methods` | `@Public` | Lists **only active, non-archived** customer-available payment methods ordered by `sortOrder`. Supports optional query filters `city`, `deliveryMethod` (`HOME_DELIVERY \| PICKUP_POINT \| CUSTOM_LOCATION`), and `orderAmount` (YER decimal string to enforce min/max limits and compute `estimatedFee`). |
| `GET /payment-methods/:id` | `@Public` | Retrieves one active payment method (`404` if disabled, archived, or missing). |
| `POST /payment-methods/validate` | Customer JWT | Validates selected `paymentMethodId` against active status, `city`, `deliveryMethod`, and `orderAmount`, returning authoritative `paymentFee` in YER (`400` if disabled/unavailable). |
| `POST /orders` | Customer JWT | Places an order using `paymentMethodId` (preferred). Backend strictly enforces availability, computes authoritative YER payment fee, and persists an immutable `paymentMethodSnapshot` on the order. |

### Public Response Shape (`GET /api/v1/payment-methods`)

```json
{
  "id": "uuid",
  "code": "jawali-wallet",
  "type": "ELECTRONIC_WALLET",
  "name": "محفظة جوالي",
  "nameEn": "Jawali Wallet",
  "nameAr": "محفظة جوالي",
  "providerName": "شركة جوالي للخدمات المالية",
  "providerNameEn": "Jawali Financial",
  "providerNameAr": "شركة جوالي للخدمات المالية",
  "description": "تحويل فوري عبر المحفظة الإلكترونية",
  "descriptionEn": "Instant mobile wallet transfer",
  "descriptionAr": "تحويل فوري عبر المحفظة الإلكترونية",
  "instructions": "قم بالتحويل إلى المحفظة 777123456 واحتفظ برقم الإيصال.",
  "instructionsEn": "Transfer to wallet 777123456 and keep the receipt number.",
  "instructionsAr": "قم بالتحويل إلى المحفظة 777123456 واحتفظ برقم الإيصال.",
  "logoUrl": "/uploads/payment-methods/jawali.png",
  "beneficiaryName": "SHELY Store",
  "accountIdentifier": "777123456",
  "accountNumber": null,
  "iban": null,
  "walletNumber": "777123456",
  "phoneNumber": "+967777123456",
  "transferDetails": null,
  "feeType": "FIXED",
  "feeValue": "250.00",
  "estimatedFee": "250.00",
  "currency": "YER",
  "availableCities": ["Sanaa", "Aden"],
  "allowedDeliveryMethods": ["HOME_DELIVERY", "PICKUP_POINT"],
  "minOrderAmount": null,
  "maxOrderAmount": null,
  "requiresTransferProof": true,
  "autoMarkPaidOnDelivery": false,
  "sortOrder": 0
}
```

### Flutter Dynamic Behavior Checklist

1. **Fetch on checkout entry & context change:** Call `GET /api/v1/payment-methods?city=<city>&deliveryMethod=<method>&orderAmount=<subtotal>` whenever checkout opens, delivery city changes, delivery method changes, or cart subtotal changes.
2. **No hardcoded lists:** Render method cards directly from API response (`logoUrl`, localized `name`, `providerName`, `description`, `estimatedFee`, `instructions`, `beneficiaryName`, `accountIdentifier`, `phoneNumber`).
3. **Graceful staleness handling:** If the user previously selected a `paymentMethodId` that disappears on refresh (or `POST /orders` returns `400`), clear the stale selection, show the server error message, and refresh `GET /api/v1/payment-methods`.
4. **Historical orders:** Render payment details from `order.paymentMethodSnapshot` (Arabic/English name, provider, account details, instructions, logo, fee) so past orders remain accurate even if the admin later edits, disables, or archives the method.

---

## 2. Admin Endpoints

Protected by `@AdminApi` (`shely-admin` JWT), `PermissionsGuard` (`payment_methods:view`, `payment_methods:create`, `payment_methods:update`, `payment_methods:delete`), and automatic `AuditInterceptor` (`entityType: "PaymentMethod"`).

| Method & Path | Permission | Audit Action | Purpose |
|---|---|---|---|
| `GET /admin/payment-methods` | `payment_methods:view` | — | Paginated list supporting `search`, `type`, `status` (`ALL \| ACTIVE \| DISABLED \| ARCHIVED`), `isActive`, `includeArchived`, `city`. Includes computed `isCustomerAvailable`, `ordersCount`, `paymentsCount`, and `canHardDelete`. |
| `GET /admin/payment-methods/:id` | `payment_methods:view` | — | Retrieve a payment method (including archived rows). |
| `POST /admin/payment-methods` | `payment_methods:create` | `CREATE` | Create a dynamic payment method (any bank, wallet, transfer company, cash, card, or custom method). |
| `PUT /admin/payment-methods/:id` | `payment_methods:update` | `UPDATE` | Update metadata, logo, bilingual copy/instructions, account details, fees, or availability rules. Never alters historical snapshots. |
| `PATCH /admin/payment-methods/:id/status` | `payment_methods:update` | `STATUS_CHANGE` | Enable or disable a payment method (`{ isActive }`). Immediately reflected in checkout enforcement and customer API cache. |
| `PATCH /admin/payment-methods/:id/restore` | `payment_methods:update` | `RESTORE` | Restore an archived or disabled method (`{ activate?: boolean }`, default `true`) without modifying historical records. |
| `PATCH /admin/payment-methods/reorder` | `payment_methods:update` | `REORDER` | Reorder payment methods (`{ ids: string[] }` or `{ items: [{ id, sortOrder }] }`). |
| `DELETE /admin/payment-methods/:id` | `payment_methods:delete` | `DELETE` | Permanently deletes unreferenced methods; archives & disables (`deletedAt = now, isActive = false`) methods referenced by historical orders or payments. |
| `POST /admin/uploads?folder=payment-methods` | Authenticated Admin | — | Upload payment method logo image (`jpeg`, `png`, `webp`, `gif`) and store returned `url` in `logoUrl`. |

---

## 3. Immutable Payment Method Snapshot

Saved on both `Order.paymentMethodSnapshot` and `Payment.paymentMethodSnapshot`:

```json
{
  "paymentMethodId": "uuid-or-null",
  "code": "jawali-wallet",
  "type": "ELECTRONIC_WALLET",
  "nameEn": "Jawali Wallet",
  "nameAr": "محفظة جوالي",
  "providerNameEn": "Jawali Financial",
  "providerNameAr": "شركة جوالي للخدمات المالية",
  "beneficiaryName": "SHELY Store",
  "accountIdentifier": "777123456",
  "accountNumber": null,
  "iban": null,
  "walletNumber": "777123456",
  "phoneNumber": "+967777123456",
  "transferDetailsEn": null,
  "transferDetailsAr": null,
  "instructionsEn": "Transfer to wallet 777123456 and keep the receipt number.",
  "instructionsAr": "قم بالتحويل إلى المحفظة 777123456 واحتفظ برقم الإيصال.",
  "logoUrl": "/uploads/payment-methods/jawali.png",
  "feeType": "FIXED",
  "feeValue": "250.00",
  "feeAmount": "250.00",
  "currency": "YER",
  "requiresTransferProof": true,
  "autoMarkPaidOnDelivery": false,
  "snapshotAt": "2026-11-21T14:00:00.000Z"
}
```
