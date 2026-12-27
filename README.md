# tawreedpluse.ye

Monorepo (npm workspaces) with two apps:

| App | Stack | Port | URL |
|---|---|---|---|
| `backend/` | NestJS + Prisma + PostgreSQL | 4000 | http://localhost:4000/api/v1 |
| `frontend/` | Next.js 14 admin dashboard | 3001 | http://localhost:3001 |

Swagger API docs: http://localhost:4000/api/docs

The frontend proxies `/api/v1/*` and `/uploads/*` to the backend (`API_PROXY_TARGET` in `frontend/.env.local`), so the browser only ever talks to port 3001.

---

## Prerequisites

- **Node.js** 20+ and npm
- **PostgreSQL** 14+ running on `localhost:5432`
- **Redis** is optional. If `REDIS_URL` is empty, the backend uses an in-memory cache and runs jobs inline.

On macOS with Homebrew:

```bash
brew install postgresql@14
brew services start postgresql@14
```

---

## First-time setup

Run all commands from the repo root unless noted.

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env`:

- `DATABASE_URL`: point it at your Postgres user. With Homebrew Postgres this is usually your macOS username and no password:
  `postgresql://<your-user>@localhost:5432/tawreed_db?schema=public`
- `JWT_ACCESS_SECRET`: set a long random value (`openssl rand -base64 48`).
- `CORS_ORIGIN`: must include `http://localhost:3001`.

The frontend needs `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL="/api/v1"
API_PROXY_TARGET="http://127.0.0.1:4000"
```

### 3. Create and seed the database

```bash
createdb tawreed_db                               # once
npm --prefix backend exec prisma migrate deploy    # apply migrations
npm run prisma:generate                            # generate Prisma client
npm run prisma:seed                                # roles, permissions, super admin
```

The seed is idempotent and creates:

- the permission catalogue and the 7 system roles (SUPER_ADMIN, ADMIN, PRODUCT_MANAGER, INVENTORY_MANAGER, ORDER_MANAGER, CUSTOMER_SUPPORT, ACCOUNTANT)
- a super admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `backend/.env`
- the default expense categories (Product Purchases, which is excluded from P&L, plus Shipping, Packaging, Marketing, Salaries, Rent, Utilities and Other)

Re-run `npm run prisma:seed` after pulling changes; it never overwrites edits made in the dashboard.

---

## Running (development)

Use two terminals:

```bash
# Terminal 1: backend (watch mode)
npm run dev:backend
```

Wait for `tawreedpluse.ye API listening on http://localhost:4000/api/v1`.

```bash
# Terminal 2: frontend
npm run dev:frontend
```

Wait for `Ready`, then open **http://localhost:3001** and sign in with the seeded admin account.

### Quick health check

```bash
curl http://localhost:4000/api/v1/health
# -> {"success":true,...,"data":{"status":"ok","database":"up",...}}
```

---

## Running (production build)

```bash
npm run build:backend
npm run build:frontend

npm --prefix backend exec prisma migrate deploy
npm --prefix backend run start:prod   # node dist/main on PORT
npm --prefix frontend run start       # next start -p 3001
```

---

## Useful scripts (root)

| Command | What it does |
|---|---|
| `npm run dev:backend` | NestJS in watch mode |
| `npm run dev:frontend` | Next.js dev server on 3001 |
| `npm run prisma:migrate` | Create/apply a new migration (dev) |
| `npm run prisma:generate` | Regenerate the Prisma client |
| `npm run prisma:seed` | Seed RBAC + super admin |
| `npm run test:backend` | Backend unit tests (pricing, order lifecycle, payment status, segments) |
| `npm --prefix backend run lint` | Lint the API |
| `npm --prefix backend run typecheck` | Typecheck the API |
| `npm --prefix backend run start:worker` | Run BullMQ background worker (`REDIS_URL`) |
| `npm --prefix frontend run lint` | Lint the dashboard |

> **WhatsApp AI Commerce:** Setup, webhook, Gemini, worker, and rollback documentation is in [`backend/docs/whatsapp-ai-commerce.md`](backend/docs/whatsapp-ai-commerce.md).

> **Node 25:** `npm test` goes through `backend/scripts/run-jest.cjs`, which adds `--no-experimental-webstorage`. That works around a Jest 29 crash on Node ≥ 25 ("Cannot initialize local storage…").

> **Don't run `npm run build:frontend` while `dev:frontend` is running.** Both write to `frontend/.next`. Stop the dev server first, then restart it after the build.

---

## Dashboard tabs

| Tab | Route | Permission |
|---|---|---|
| Dashboard | `/` | `dashboard:view` |
| Products | `/products`, `/products/new`, `/products/:id`, `/products/:id/edit` | `products:*` |
| Categories / Brands | `/categories`, `/brands` | `categories:*`, `brands:*` |
| Inventory | `/inventory` | `inventory:*` |
| Orders | `/orders`, `/orders/:id`, `/orders/:id/invoice` | `orders:*`, `payments:create` |
| Customers | `/customers`, `/customers/:id` | `customers:*` |
| Coupons | `/coupons` | `coupons:*` |
| Suppliers / Purchase orders | `/suppliers`, `/suppliers/:id`, `/purchase-orders`, `/purchase-orders/new`, `/purchase-orders/:id` | `suppliers:*`, `purchases:*` |
| Expenses / Reports | `/expenses`, `/reports` | `expenses:*`, `reports:*` |
| App content | `/content` | `content:*`, `settings:*` |
| Notifications | `/notifications` | `notifications:*` |
| Users / Roles / Audit logs | `/users`, `/roles`, `/audit-logs` | `users:*`, `roles:*`, `audit:view` |
| Settings | `/settings` | `settings:*` |
| My profile | `/profile` | any signed-in user |

The sidebar hides tabs the user can't open, and each page shows a "restricted" state when opened without permission. The API enforces the same permissions with backend guards, so hiding tabs is only a convenience.

---

## Troubleshooting

- **`Can't reach database server at localhost:5432`**: Postgres isn't running. Start it with `brew services start postgresql@14` and check with `pg_isready -h localhost`.
- **`database "tawreed_db" does not exist`**: run `createdb tawreed_db`, then migrate and seed (step 3).
- **Port already in use (4000 / 3001)**: find the process with `lsof -nP -iTCP:4000 -sTCP:LISTEN` and stop it.
- **Frontend loads but API calls fail**: make sure the backend is running and `API_PROXY_TARGET` points to it. Restart `dev:frontend` after changing `.env.local`.
- **Login returns 400 when calling the API directly**: the admin login body is `{"identifier": "...", "password": "..."}` (not `email`).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the architecture overview.
# tawreedpluse-web2
