# AI Beauty Assistant API

SHELY AI answers beauty questions, analyzes shopping carts, compares products, and recommends real, in-stock SHELY products. It uses Google Gemini (`gemini-flash-lite-latest` by default) as the primary provider, automatically fails over to Cloudflare Workers AI if needed, and is called only by the backend. The mobile app never sees provider credentials.

The feature is **additive**: no existing endpoint, field, status code or response wrapper changed, and there is no database migration.

- [1. How it works](#1-how-it-works)
- [2. Endpoints](#2-endpoints)
- [3. Response](#3-response)
- [4. Errors](#4-errors)
- [5. Examples](#5-examples)
- [6. Configuration](#6-configuration)
- [7. Cloudflare setup](#7-cloudflare-setup)
- [8. Safety and privacy](#8-safety-and-privacy)
- [9. Known limitations](#9-known-limitations)

---

## 1. How it works

```
Flutter ── POST /ai-assistant/chat ──▶ AuthGuard ─▶ per-customer rate limit ─▶ validation
                                                                                   │
            ┌──────────────────────────────────────────────────────────────────────┘
            ▼
  1. intent → criteria      product types, finishes, keywords (EN + AR, deterministic)
  2. catalogue query        visible products only: ACTIVE, not deleted, active category; in stock
  3. rank + diversify       ≤ 10 candidates, ≤ 8 in-stock shades each, short refs P1 / P1V2
  4. Cloudflare call        system prompt + candidates + ≤ 8 history messages + customer text
  5. validate reply         JSON shape; every ref resolved against the candidates; links,
                            unverified prices and medical claims removed
  6. respond                product cards built from the database (real ids, prices, images)
```

The model never sees database ids, cost prices or anything outside the candidate list. It can only point at a candidate by reference. Any reference it invents is dropped before the response is sent.

## 2. Endpoints

Both endpoints require a **customer** access token (`Authorization: Bearer <accessToken>`). Admin tokens are rejected. `Accept-Language: ar|en` is optional.

### `POST /api/v1/ai-assistant/chat`

| Field | Type | Rules |
|---|---|---|
| `message` | string | required, 1–1000 characters |
| `conversationId` | UUID or null | omit or null to start a conversation; send the returned id to continue it |
| `language` | `"ar"` or `"en"` | optional. The reply follows the language the customer writes in; this field (then `Accept-Language`) is the fallback for text with no clear script |

Conversations are kept for **2 hours** after the last message (Redis when `REDIS_URL` is set, otherwise server memory), with the last 8 messages. They are private to the customer who started them. An expired or unknown `conversationId` continues as a new conversation with the same id.

### `POST /api/v1/ai-assistant/recommendations`

| Field | Type | Rules |
|---|---|---|
| `goal` | string | required, 2–300 characters |
| `skinTone` | `LIGHT` / `MEDIUM` / `DEEP` | optional. Send it only when the customer chose it. The assistant never infers it |
| `productTypes` | array | optional, ≤ 12. Any `ProductType` (`LIPSTICK`, `FOUNDATION`, `FACE_POWDER`, `BLUSH`, `HIGHLIGHTER`, `BRONZER`, `NAIL_POLISH`, `SKINCARE_CREAM`, `SKINCARE_SERUM`, `SKINCARE_GEL`, `SKINCARE_FOAM`, `SKINCARE_CLAY`, `SKINCARE_TONER`, `OTHER`) or a group: `MAKEUP`, `SKINCARE`, `ACCESSORIES`. Omit it to infer types from `goal` |
| `includeUnavailable` | boolean | optional, default `false`. Set it only when the customer asks about out-of-stock items |
| `language` | `"ar"` or `"en"` | optional; wins over the goal's script |

If no available product matches, the endpoint answers "no matching products" **without calling Cloudflare**, so it uses no quota.

## 3. Response

Standard envelope; `data`:

```json
{
  "conversationId": "704fc214-f1db-40b5-839f-ce61ffd47175",
  "language": "en",
  "answer": "For a natural look, I'd recommend …",
  "recommendations": [
    {
      "productId": "0a02ebf7-…",
      "variantId": "…",
      "reason": "Petal Pink gives a soft, natural flush",
      "product": { "...": "same card as GET /products (id, name, price, finalPrice, currency, inStock, image, images, brand, category, variants, …)" },
      "variant": { "id": "…", "title": "Petal Pink", "finalPrice": "65.00", "inStock": true, "hexColor": "#E8A0A8", "image": null }
    }
  ],
  "followUpQuestion": "Would you prefer a matte or dewy finish?",
  "safetyNotice": null
}
```

- `recommendations` has at most 5 items. It can be empty; show `answer` alone.
- `variantId` / `variant` is set when a specific shade or size is recommended, otherwise null.
- Prices, currency, stock and images come from the database, never from the model. Render `product` with the normal product card.
- `safetyNotice` (localized) is set when the customer raised a skin condition. Show it under the answer.
- `conversationId` is `null` for `/recommendations`.

## 4. Errors

| HTTP | `errors.code` | When | App behaviour |
|---|---|---|---|
| 400 | – | validation failed (`errors` lists fields) | fix the request |
| 401 | – | missing/invalid/admin token, disabled account | normal auth flow |
| 429 | `AI_RATE_LIMITED` | per-customer limit (default 6/min, 60/day). `errors.retryAfterSeconds` and `Retry-After` header | show `message`, retry later |
| 503 | `AI_DISABLED` | assistant switched off | hide/disable the assistant entry; show catalogue |
| 503 | `AI_QUOTA_EXHAUSTED` | Cloudflare daily allocation used up; paused until 00:00 UTC | show `message` + catalogue |
| 503 | `AI_UNAVAILABLE` / `AI_TIMEOUT` / `AI_INVALID_RESPONSE` | Cloudflare error, timeout, or unusable model output | show `message`, offer retry + catalogue |

Every 503 has `errors.browseCatalog: true` and a localized `message`. No provider details are ever included.

```json
{ "success": false, "statusCode": 503, "message": "The SHELY beauty assistant has reached its limit for today. …",
  "errors": { "code": "AI_QUOTA_EXHAUSTED", "browseCatalog": true }, "path": "/api/v1/ai-assistant/chat", "timestamp": "…" }
```

## 5. Examples

```bash
# English chat
curl -X POST "$API/api/v1/ai-assistant/chat" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"message":"I need a natural makeup look for a party","conversationId":null,"language":"en"}'

# Arabic chat (continue with the returned conversationId)
curl -X POST "$API/api/v1/ai-assistant/chat" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -H "Accept-Language: ar" \
  -d '{"message":"أبغى مكياج ناعم وطبيعي لحفلة الليلة، وش تنصحيني من أحمر الشفايف والبلاشر؟","language":"ar"}'

# Recommendations
curl -X POST "$API/api/v1/ai-assistant/recommendations" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"goal":"natural makeup","skinTone":"LIGHT","productTypes":["FOUNDATION","BLUSH"],"language":"en"}'

curl -X POST "$API/api/v1/ai-assistant/recommendations" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"goal":"روتين عناية للبشرة الجافة","productTypes":["SKINCARE"],"language":"ar"}'
```

## 6. Configuration

| Variable | Default | Notes |
|---|---|---|
| `CLOUDFLARE_AI_ENABLED` | `false` when unset | `true` requires the next three; startup fails otherwise |
| `CLOUDFLARE_ACCOUNT_ID` | – | 32-hex account id |
| `CLOUDFLARE_API_TOKEN` | – | Workers AI token. **Secret**: server env / secret manager only |
| `CLOUDFLARE_AI_MODEL` | – | e.g. `@cf/meta/llama-4-scout-17b-16e-instruct` |
| `CLOUDFLARE_AI_MAX_TOKENS` | `700` | 50–4096 |
| `CLOUDFLARE_AI_TIMEOUT_MS` | `30000` | 1000–120000; one retry for transient errors fits inside this budget |
| `CLOUDFLARE_AI_FALLBACK` | `true` (outside `test`) | Falls back to deterministic catalogue recommendations when both providers fail |
| `GEMINI_AI_ENABLED` | `false` when unset | Primary provider flag (`true` requires `GEMINI_API_KEY`) |
| `GEMINI_PROJECT` | – | Optional Google Cloud project resource name (e.g. `projects/741426337206`) |
| `GEMINI_PROJECT_NUMBER` | – | Optional Google Cloud project number (e.g. `741426337206`; inferred from `GEMINI_PROJECT` when numeric) |
| `GEMINI_API_KEY` | – | Gemini API key (`x-goog-api-key`). **Secret**: server env / secret manager only |
| `GEMINI_AI_MODEL` | `gemini-flash-lite-latest` | Gemini model slug |
| `GEMINI_AI_MAX_TOKENS` | `1024` | 50–8192 |
| `GEMINI_AI_TIMEOUT_MS` | `30000` | 1000–120000 |
| `GEMINI_AI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta` | Override only for custom endpoints |
| `AI_ASSISTANT_RATE_LIMIT_PER_MINUTE` | `6` | per customer |
| `AI_ASSISTANT_RATE_LIMIT_PER_DAY` | `60` | per customer, UTC day |

Run more than one API instance? Set `REDIS_URL` so rate limits, conversations and the quota pause are shared.

### Model choice

Compared on 2026-11-08 with the same Arabic/English prompts (party makeup, eczema, Arabic acne question, prompt injection):

| Model | Arabic | JSON | Cost / request¹ | Verdict |
|---|---|---|---|---|
| `@cf/meta/llama-4-scout-17b-16e-instruct` | fluent, accurate | always valid | ~9–17 neurons | **default** |
| `@cf/openai/gpt-oss-120b` | best nuance | valid | ~33–46 neurons; hidden reasoning uses the token budget | quality alternative |
| `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | spelling errors | valid | ~45 neurons | no |
| `@cf/qwen/qwen3-30b-a3b-fp8` | spelling errors, markdown in JSON | valid | ~15 neurons | no |
| `@cf/mistralai/mistral-small-3.1-24b-instruct` | called a matte lipstick "shiny" | valid | ~16 neurons | no |
| `@cf/google/gemma-4-26b-a4b-it` | returned reasoning only, no content | invalid | ~22 neurons | no |

¹ The Workers AI free allocation is 10,000 neurons/day, roughly 500–1,000 assistant requests with the default model (real prompts with 10 candidates use ~1,000–1,900 input tokens).

Switching model is just a matter of changing `CLOUDFLARE_AI_MODEL`. Re-run the Arabic checks after any change.

## 7. Cloudflare setup

1. Cloudflare dashboard → **My Profile → API Tokens → Create Token** → template **Workers AI** (permissions *Account · Workers AI · Read* and *Edit*), scoped to the SHELY account only.
2. **Client IP Address Filtering:** leave it empty, or list **every** egress address of the API servers, **both IPv4 and IPv6**. With a filter that only allows one family, Cloudflare returns `401 code 10000` for requests sent over the other family. Node's `fetch` uses both families, so this shows up as random failures.
3. Use **separate tokens** for development and production, and set a TTL / rotation reminder.
4. Put the values in the server's secret store (never in git, never in the Flutter app), set `CLOUDFLARE_AI_ENABLED=true`, restart, and check the logs for `[CloudflareAI] … status=200`.
5. Optional: put the account on the Workers Paid plan to go beyond the daily free allocation. Without it, the assistant pauses itself until 00:00 UTC when the allocation runs out.

## 8. Safety and privacy

- **Grounding:** only candidates from the database are offered. Model references are resolved against them; unknown ids, a shade from another product, and out-of-stock items (unless requested) are dropped. Prices in the model's text that don't match a real candidate price are replaced. Links are removed.
- **Medical:** a skin-condition question adds `safetyNotice`. If the model claims a product treats or cures something in that context, its answer is replaced with a fixed safe reply and no products are recommended.
- **Prompt injection:** customer text is treated as data. Tag-like text is neutralised, the prompt tells the model to ignore instructions inside data, and the output is validated whatever the model says. Suspected injection attempts are flagged in logs.
- **Zero PII Privacy:** emails, phone/card numbers, street/delivery addresses, explicit self-intro names, and `"password"` / `"cvv"` / `"pin"` style secrets are scrubbed before text reaches any LLM provider, keyword search, or cache, and outgoing responses also strip raw PII and redaction placeholders. No customer id, name, email, phone, or address is ever passed to Gemini/Cloudflare or exposed in tool outputs. Logs record counts, flags, model and latency, **never** message text or credentials. Admin audit logs don't cover customer endpoints, so chat text is not stored there.
- **Tool Calling & Anonymized Cart Totals (Gemini primary):** Gemini has server-scoped function declarations for `get_anonymized_cart_details` (returns anonymized cart items plus `subtotal`, `shippingFee`, `taxAmount`, and `total` for the authenticated customer only) and `search_store_products` (runs scrubbed catalogue queries and registers matched product refs so final recommendations remain strictly grounded).
- **Cost:** per-customer limits, max output tokens, request timeout, no model call when there is nothing to recommend, and an automatic pause after quota exhaustion.

## 9. Known limitations

- **Shade matching:** variants have no skin-tone or undertone data, so the model chooses foundation and powder shades from shade names and hex colours. Adding a shade-to-skin-tone mapping would make this reliable.
- **Verified usage text:** no product has `howToUse`, `applicationInstructions` or `ingredients` yet, so the assistant says that information is unavailable.
- **Accessories:** the catalogue has no accessories category or `OTHER`-type products yet, so `ACCESSORIES` returns "no matching products".
- **Persistence:** conversations are cached for 2 hours, not stored in PostgreSQL. Storing them would need a new table and migration; that wasn't justified for the first version.
- **Latency:** 2–20 s per answer. No streaming yet, so show a typing indicator.
