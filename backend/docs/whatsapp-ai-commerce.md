# Tawreed Plus (`tawreedpluse.ye`) — WhatsApp AI Commerce Integration

Complete setup, operations, security, and deployment guide for the WhatsApp Business Cloud API + Google Gemini AI Sales Assistant.

---

## 1. Architecture & Guarantees

- **Single Source of Truth:** Uses the existing PostgreSQL database (`Product`, `ProductVariant`, `Category`, `CartItem`, `DeliverySettings`, `PickupPoint`, `PaymentMethodConfig`, `Coupon`, `Order`, `OrderItem`, `OrderInvoice`, `Customer`) managed via the existing admin dashboard.
- **Wholesale Qualification Gate:** Every new WhatsApp customer completes a deterministic backend-enforced 3-step qualification flow (confirming they are a shop owner / business owner / wholesaler, collecting business name and business address) before Gemini or any catalog/price/cart/order endpoint reveals wholesale YER prices or accepts wholesale orders. Statuses: `NEW`, `QUALIFICATION_PENDING`, `ELIGIBLE`, `NOT_ELIGIBLE`, `SUSPENDED`, synchronized with `Customer.status` and manageable via `PATCH /api/v1/admin/customers/:id/qualification`.
- **No Direct DB Access by Gemini:** Google Gemini runs strictly through 9 validated NestJS backend tools (`search_products`, `get_product_details`, `check_inventory`, `add_to_cart`, `update_cart`, `remove_from_cart`, `calculate_cart`, `confirm_order`, `get_order_status`), each enforcing `ELIGIBLE` wholesale status independently of Gemini.
- **PDF Invoice & Delivery:** Every confirmed `TWD-` order generates a branded Tawreed Plus PDF invoice (`OrderInvoice`), stores it via `StorageService`, and delivers it over WhatsApp both to the customer and to the admin WhatsApp phone configured in Dashboard (`CONTACT_INFO.whatsapp`). Delivery failures are tracked for safe retry without cancelling the order.
- **SHELY Separation & Backward Compatibility:** JWT tokens issue `tawreed-admin` / `tawreed-customer` (`tawreed-api`) while verifying both `tawreed-*` and legacy `shely-*` tokens during transition; `/api/v1/ai-assistant/*` and Flutter APIs remain intact; default delivery methods ship free (`0.00 YER`) with `taxRatePercent: 0` unless configured in Dashboard.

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
| `WHOLESALE_HIDE_PUBLIC_PRICES` | Recommended (`true`) | `true` | Redacts wholesale YER prices on public/unqualified `GET /api/v1/products*` requests. |
| `WHOLESALE_AUTO_QUALIFY` | Optional | `true` | Automatically promotes WhatsApp shoppers to `ELIGIBLE` once all 3 wholesale questions are answered (set `false` for manual admin approval). |
| `PUBLIC_URL` | Yes in prod | — | Public HTTPS API URL so product `/images/*`, `/uploads/*`, and invoice URLs resolve to HTTPS for Meta fetches. |
| `REDIS_URL` | Recommended | — | Redis connection string for shared rate limits and BullMQ worker mode. |

---

## 3. Database Migration & Safe Seed Policy

Both migrations are strictly additive:
- `20261227120000_whatsapp_ai_commerce` (`whatsapp_customers`, `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_webhook_events`, `ai_tool_logs`, nullable `orders.idempotencyKey`)
- `20261227150000_tawreed_qualification_invoices` (`WholesaleQualificationStatus`, `InvoiceDeliveryStatus`, nullable/defaulted qualification columns on `customers`, and `order_invoices` table)

Legacy SHELY beauty catalog seeds are gated off by default (`SEED_LEGACY_SHELY_CATALOG` must not be enabled on Tawreed Plus). Run only RBAC / YER reference seeding when initializing a fresh Tawreed Plus database:

```bash
cd backend
npx prisma migrate deploy
npx prisma generate
# Dedicated fresh database only (never run blindly against populated prod):
ALLOW_PRODUCTION_DB_WRITE=true npm run prisma:seed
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

- **Admin Endpoints** (protected by `@AdminApi(...)`):
  - `GET /api/v1/admin/whatsapp/conversations` — list WhatsApp customer sessions and message/tool counts.
  - `GET /api/v1/admin/whatsapp/conversations/:id` — inspect full message history (`SENT` / `DELIVERED` / `READ` / `FAILED`) and Gemini `ai_tool_logs`.
  - `GET /api/v1/admin/whatsapp/events` — monitor webhook deduplication, failures, and retry attempts.
  - `GET /api/v1/admin/whatsapp/invoices/:orderId/pdf` — stream the generated PDF invoice (`application/pdf`).
  - `POST /api/v1/admin/whatsapp/invoices/:orderId/retry` — retry PDF WhatsApp delivery for customer and Dashboard-configured admin WhatsApp number.
  - `PATCH /api/v1/admin/customers/:id/qualification` — approve (`ELIGIBLE`), reject (`NOT_ELIGIBLE`), suspend (`SUSPENDED`), or reset wholesale qualification status.
- **Audit Logs:** Every confirmed WhatsApp order records an `audit_logs` entry (`entityType: 'WhatsAppOrder'`, `action: 'CREATE'`) plus `order_status_history`.
- **Health Check:** `GET /api/v1/health` reports database latency as well as active `cache`, `queue`, and `storage` drivers.

---

## 7. Rollback Strategy

1. **Instant Feature Kill Switch (Zero Downtime):** Set `WHATSAPP_ENABLED=false` in Vercel / backend environment and redeploy (or disable webhook subscription in Meta Developer Portal). Existing Flutter app, Dashboard, and Orders APIs remain 100% unaffected.
2. **Deployment Rollback:** Run `vercel rollback <previous-deployment-url>` (or promote the previous ready backend deployment in Vercel Dashboard).
3. **Database Compatibility:** Because all schema changes are additive (`whatsapp_*` tables and nullable `orders.idempotencyKey`), rolling back application code to the previous release requires **no destructive database rollback**.

---

## 8. Free WhatsApp Cloud API Sandbox (TEST MODE)

Use Meta's official free test WhatsApp Business Account and test phone number for local development and QA without touching production numbers, production databases, or Vercel env vars.

### Sandbox Safeguards
- **Isolated Env File:** Copy `backend/.env.sandbox.example` to `backend/.env.sandbox` (gitignored) and run with `npm --prefix backend run start:sandbox` (`ENV_FILE=.env.sandbox`).
- **Explicit `TEST MODE`:** Outbound sandbox texts, image captions, interactive footers, startup logs, webhook responses (`mode: "TEST_MODE"`), and `GET /api/v1/admin/whatsapp/sandbox-status` all clearly identify sandbox mode.
- **Verified Recipients Only:** When `WHATSAPP_TEST_MODE=true` (or `WHATSAPP_SANDBOX_MODE=true`), both inbound processing and outbound Graph API calls are restricted strictly to phone numbers listed in `WHATSAPP_TEST_RECIPIENTS` (unverified numbers are blocked with `SANDBOX_UNVERIFIED_RECIPIENT`).
- **Production Guard:** Startup fails immediately if `WHATSAPP_TEST_MODE=true`, `WHATSAPP_SANDBOX_MODE=true`, `WHATSAPP_TEST_RECIPIENTS` is set, or a `WHATSAPP_SANDBOX_PHONE_NUMBER_ID` is used when `NODE_ENV=production` or `VERCEL_ENV=production`.

### Quick Commands
```bash
# Validate sandbox configuration without printing secrets
npm --prefix backend run whatsapp:sandbox -- verify-env

# Send Meta hello_world template to first verified test recipient
npm --prefix backend run whatsapp:sandbox -- send-hello

# Start backend in isolated TEST MODE
npm --prefix backend run start:sandbox

# Expose local webhook over HTTPS (example: Cloudflare Quick Tunnel or ngrok)
cloudflared tunnel --url http://127.0.0.1:4000

# Verify GET challenge, invalid signature rejection, and duplicate protection locally
npm --prefix backend run whatsapp:sandbox -- simulate-webhook http://127.0.0.1:4000
```
