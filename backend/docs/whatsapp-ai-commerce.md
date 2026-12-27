# Tawreed Plus (`tawreedpluse.ye`) — WhatsApp AI Commerce Integration

Complete setup, operations, security, and deployment guide for the WhatsApp Business Cloud API + Google Gemini AI Sales Assistant.

---

## 1. Architecture & Guarantees

- **Single Source of Truth:** Uses the existing PostgreSQL database (`Product`, `ProductVariant`, `Category`, `CartItem`, `DeliverySettings`, `PickupPoint`, `PaymentMethodConfig`, `Coupon`, `Order`, `OrderItem`, `Customer`) managed via the existing admin dashboard.
- **No Direct DB Access by Gemini:** Google Gemini runs strictly through 9 validated NestJS backend tools (`search_products`, `get_product_details`, `check_inventory`, `add_to_cart`, `update_cart`, `remove_from_cart`, `calculate_cart`, `confirm_order`, `get_order_status`).
- **Transactional Checkout & Stock Safety:** `confirm_order` re-validates live cart items, YER prices, delivery fees, payment fees, and coupons against a SHA-256 `confirmationHash`, then calls `OrdersService.create(...)` with `InventoryService.reserve` (`SELECT ... FOR UPDATE` row locking) and `Order.idempotencyKey` to prevent overselling and duplicate confirmations.
- **Webhook Security & Idempotency:**
  - `GET /api/v1/whatsapp/webhook` verifies `hub.mode=subscribe` and `hub.verify_token`, returning raw plain text `hub.challenge`.
  - `POST /api/v1/whatsapp/webhook` verifies `X-Hub-Signature-256` (`HMAC-SHA256` over raw request bytes `req.rawBody` using `WHATSAPP_APP_SECRET`) and deduplicates every message/status event in `whatsapp_webhook_events` (`dedupKey` unique constraint).
- **Backward Compatibility:** Existing Flutter mobile APIs, JWT audiences, and the existing `/api/v1/ai-assistant/*` endpoints remain untouched.

---

## 2. Environment Variables

Configure these server-side variables in `backend/.env` (development) or Vercel Project Environment Variables (production). **Never expose any of these to `frontend/`.**

| Variable | Required | Default | Description |
|---|---|---|---|
| `WHATSAPP_ENABLED` | Yes (`true` in prod) | `false` | Enables WhatsApp webhook signature enforcement and Cloud API sending. |
| `WHATSAPP_VERIFY_TOKEN` | When enabled | — | Secret token matched during Meta webhook `GET` verification. |
| `WHATSAPP_APP_SECRET` | When enabled | — | Meta App Secret used to verify `X-Hub-Signature-256` over raw JSON body. |
| `WHATSAPP_ACCESS_TOKEN` | When enabled | — | Permanent System User token with `whatsapp_business_messaging` permission. |
| `WHATSAPP_PHONE_NUMBER_ID` | When enabled | — | Numeric WhatsApp Business Phone Number ID from Meta Developer Portal. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Recommended | — | WABA ID for account reference. |
| `WHATSAPP_API_VERSION` | Optional | `v21.0` | Meta Graph API version (`v\d+\.\d+`). |
| `WHATSAPP_PROCESSING_MODE` | Optional | `auto` | `auto`, `inline`, or `queue`. See Section 5. |
| `GEMINI_AI_ENABLED` | Yes (`true`) | `false` | Enables Google Gemini API client. |
| `GEMINI_API_KEY` | Yes | — | Google AI Studio / Gemini API key (sent server-side via `x-goog-api-key`). |
| `WHATSAPP_GEMINI_MODEL` | Optional | `gemini-flash-lite-latest` | Gemini model used for WhatsApp commerce tool-calling. |
| `WHATSAPP_GEMINI_TIMEOUT_MS` | Optional | `18000` | Timeout budget per turn (keep ≤ 20000 ms on Vercel 30s functions). |
| `WHATSAPP_GEMINI_MAX_TOKENS` | Optional | `1400` | Max output tokens per Gemini response. |
| `WHATSAPP_MAX_TOOL_ROUNDS` | Optional | `5` | Max function-calling rounds per inbound customer message. |
| `WHATSAPP_MAX_PRODUCT_CARDS` | Optional | `4` | Max product image cards sent per turn. |
| `WHATSAPP_RATE_LIMIT_PER_MINUTE` | Optional | `12` | Per-customer inbound message rate limit per minute. |
| `WHATSAPP_RATE_LIMIT_PER_DAY` | Optional | `150` | Per-customer inbound message rate limit per day. |
| `PUBLIC_URL` | Yes in prod | — | Public HTTPS API URL so product `/images/*` and `/uploads/*` resolve to HTTPS for Meta image fetches. |
| `REDIS_URL` | Recommended | — | Redis connection string for shared rate limits and BullMQ worker mode. |

---

## 3. Database Migration & RBAC Seed

The WhatsApp migration (`20261227120000_whatsapp_ai_commerce`) is strictly additive (`whatsapp_customers`, `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_webhook_events`, `ai_tool_logs`, and nullable `orders.idempotencyKey`).

Run against your target PostgreSQL database (`DATABASE_URL_UNPOOLED` for Prisma CLI):

```bash
cd backend
npx prisma migrate deploy
npx prisma generate
npm run prisma:seed   # syncs the new `whatsapp:view` RBAC permission
```

---

## 4. Meta WhatsApp Cloud API Setup

1. In **Meta for Developers** → your App → **WhatsApp → Configuration**:
   - **Callback URL:** `https://<your-backend-domain>/api/v1/whatsapp/webhook`
   - **Verify Token:** Exact value of `WHATSAPP_VERIFY_TOKEN`
   - Click **Verify and Save** (`GET /api/v1/whatsapp/webhook` returns raw `hub.challenge`).
2. Under **Webhook fields**, subscribe to **`messages`**.
3. Ensure **`PUBLIC_URL`** (or `S3_PUBLIC_URL` when using S3/Neon Object Storage) is a public **`https://`** domain without Vercel SSO protection blocking Meta's servers, so product images sent via `sendImage` can be fetched by WhatsApp servers. (If Vercel `ssoProtection` is enabled on `*.vercel.app`, bind a custom domain or disable protection on `/api/v1/whatsapp/webhook`, `/images/*`, and `/uploads/*`.)

---

## 5. Background Worker vs. Vercel Serverless

- **`WHATSAPP_PROCESSING_MODE=auto` (Default):**
  - On **Vercel Serverless** (`VERCEL=1`), `auto` automatically runs `processInboundEvent` **inline (awaited)** before returning `200 OK`, because serverless lambdas freeze immediately after sending an HTTP response and cannot keep in-process BullMQ workers alive. Keep `WHATSAPP_GEMINI_TIMEOUT_MS=18000` so Gemini + Graph API calls finish comfortably inside `vercel.json`'s `maxDuration: 30`.
  - On a **persistent container / VM with `REDIS_URL`**, `auto` enqueues inbound events onto BullMQ (`whatsapp.inbound`, 5 retries with exponential backoff) and processes them asynchronously.
- **Dedicated Worker Process (Optional for high volume with Redis):**
  ```bash
  npm --prefix backend run build
  npm --prefix backend run start:worker
  ```
  Wait-free `200 OK` webhook acknowledgment is achieved by running `start:worker` alongside an API process with `REDIS_URL` and `WHATSAPP_PROCESSING_MODE=queue`.

---

## 6. Monitoring, Observability & Admin Inspection

- **Admin Endpoints** (protected by `@AdminApi('WhatsApp')` and `whatsapp:view` permission):
  - `GET /api/v1/admin/whatsapp/conversations` — list WhatsApp customer sessions and message/tool counts.
  - `GET /api/v1/admin/whatsapp/conversations/:id` — inspect full message history (`SENT` / `DELIVERED` / `READ` / `FAILED`) and Gemini `ai_tool_logs`.
  - `GET /api/v1/admin/whatsapp/events` — monitor webhook deduplication, failures, and retry attempts.
- **Audit Logs:** Every confirmed WhatsApp order records an `audit_logs` entry (`entityType: 'WhatsAppOrder'`, `action: 'CREATE'`) plus `order_status_history`.
- **Health Check:** `GET /api/v1/health` reports database latency as well as active `cache`, `queue`, and `storage` drivers.

---

## 7. Rollback Strategy

1. **Instant Feature Kill Switch (Zero Downtime):** Set `WHATSAPP_ENABLED=false` in Vercel / backend environment and redeploy (or disable webhook subscription in Meta Developer Portal). Existing Flutter app, Dashboard, and Orders APIs remain 100% unaffected.
2. **Deployment Rollback:** Run `vercel rollback <previous-deployment-url>` (or promote the previous ready backend deployment in Vercel Dashboard).
3. **Database Compatibility:** Because all schema changes are additive (`whatsapp_*` tables and nullable `orders.idempotencyKey`), rolling back application code to the previous release requires **no destructive database rollback**.
