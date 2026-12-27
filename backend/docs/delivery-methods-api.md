# Three Delivery Methods API

Backend support for `HOME_DELIVERY`, `PICKUP_POINT`, and `CUSTOM_LOCATION` in the SHELY NestJS + Prisma + PostgreSQL API.

All endpoints use `/api/v1`, the `{ success, statusCode, message, data, meta? }` envelope, YER base currency (decimal strings like `"1500.00"`), and `Accept-Language: ar|en` (default `ar`).

## 1. Customer & Public Endpoints

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /delivery/methods` | `@Public` | Lists enabled delivery methods (`isEnabled = true`) with localized copy and YER fees. |
| `GET /delivery/pickup-points` | `@Public` | Lists active, non-deleted pickup points with optional `city`, `area`, `search`, `page`, `limit` filtering. |
| `GET /delivery/pickup-points/:id` | `@Public` | Returns one active pickup point's details and resolved YER delivery fee (`404` if inactive or missing). |
| `POST /delivery/validate` | Customer JWT | Validates method-specific required/optional fields, checks active pickup points, rejects fee tampering, and calculates server-side YER totals (`subtotal`, `discountAmount`, `deliveryFee`, `taxAmount`, `totalAmount`). |
| `POST /orders` | Customer JWT | Places an order with `deliveryMethod` (`HOME_DELIVERY`, `PICKUP_POINT`, `CUSTOM_LOCATION`) or legacy `{ addressId }`. Snapshots `deliveryMethod`, `pickupPointId`, `shippingAddress` / `deliveryDetails`, `deliveryFeeSnapshot`, and `deliveryMethodSnapshot`. |
| `PATCH /orders/:id/pickup-point` | Customer JWT | Changes `pickupPointId` on a `PENDING`, unpaid `PICKUP_POINT` order before admin confirmation, recomputing fee, tax, total, and snapshot server-side. |

## 2. Admin Endpoints

Protected by `@AdminApi` (`shely-admin` JWT) + `PermissionsGuard` (`delivery:view`, `delivery:create`, `delivery:update`, `delivery:delete`) + automatic `AuditInterceptor`.

| Method & Path | Permission | Purpose |
|---|---|---|
| `GET /admin/delivery/settings` | `delivery:view` | List all three delivery methods and their YER fees. |
| `GET /admin/delivery/settings/:method` | `delivery:view` | Get settings for one `DeliveryMethod`. |
| `PUT /admin/delivery/settings/:method` | `delivery:update` | Update `fee`, `isEnabled`, localized names/descriptions, and `sortOrder`. Syncs `HOME_DELIVERY.fee` with `STORE.defaultShippingFee`. |
| `PATCH /admin/delivery/settings/:method/status` | `delivery:update` | Activate/deactivate a delivery method (`{ isEnabled }`). |
| `PATCH /admin/delivery/settings/:method/fee` | `delivery:update` | Update delivery fee in YER (`{ fee }`). |
| `GET /admin/delivery/pickup-points` | `delivery:view` | Paginated pickup point list (`city`, `area`, `isActive`, `search`). |
| `GET /admin/delivery/pickup-points/:id` | `delivery:view` | Get pickup point details. |
| `POST /admin/delivery/pickup-points` | `delivery:create` | Create a pickup point (optional individual `fee` override and coordinates). |
| `PUT /admin/delivery/pickup-points/:id` | `delivery:update` | Update pickup point details, coordinates, active status, or individual fee (`null` clears override). |
| `PATCH /admin/delivery/pickup-points/:id/status` | `delivery:update` | Activate/deactivate a pickup point (`{ isActive }`). |
| `PATCH /admin/delivery/pickup-points/:id/fee` | `delivery:update` | Set or clear (`null`) a pickup point's individual YER fee. |
| `DELETE /admin/delivery/pickup-points/:id` | `delivery:delete` | Hard-deletes unused pickup points; soft-deletes & deactivates pickup points referenced by orders. |

