# Cerquita

Multi-tenant food ordering platform. Each restaurant gets its own themed
storefront (own subdomain, colors and menu), customers order for delivery,
pickup or dine-in via a table QR code, merchants run their kitchen from a
live Kanban board, couriers claim and deliver orders, and admins oversee
stores, users, payouts and platform metrics.

## Features by role

- **Customer**: browse nearby restaurants, order for delivery or pickup, pay
  with cash, a mock test card or Wompi (card/PSE/Nequi), track an order live,
  reorder, save addresses, get web push notifications on status changes.
- **Guest (table order)**: scan a table's QR code, order without creating an
  account, pay in cash at the table, track the order with a signed cookie
  instead of a login.
- **Merchant**: onboard a store, manage menu/categories/products and their
  option groups, run the order Kanban (accept, prepare, mark ready, hand
  off), manage tables and their QR codes, view store metrics and payouts.
- **Courier**: see a pool of unassigned deliveries plus their own, claim and
  advance an order (picked up → delivered), get push notifications on
  assignment.
- **Admin**: review and activate/suspend stores, set commission per store,
  manage user roles, generate and mark payouts as paid, view platform-wide
  KPIs.

## Stack

- [Next.js 15](https://nextjs.org) (App Router, React 19, Turbopack)
- [Tailwind CSS v4](https://tailwindcss.com) + [shadcn/ui](https://ui.shadcn.com) (Radix primitives)
- [Supabase](https://supabase.com) (Postgres, Auth, Realtime, Storage, RLS)
- [Zustand](https://zustand-demo.pmnd.rs) for client state (cart)
- [react-hook-form](https://react-hook-form.com) + [zod](https://zod.dev) v4 for forms and validation
- [Vitest](https://vitest.dev) + Testing Library for unit tests, [Playwright](https://playwright.dev) for e2e
- Vanilla Leaflet for maps, [sonner](https://sonner.emilkowal.ski) for toasts
- [web-push](https://github.com/web-push-libs/web-push) for browser push notifications

No Docker is required to run or test the app. `types/database.ts` is
hand-maintained (not generated) unless you regenerate it locally with Docker
available (see [Scripts](#scripts)).

## Architecture

- **Route groups** under `app/`:
  - `(public)` — home, `/t/[slug]` storefront, `/t/[slug]/mesa/[token]` table
    entry point and checkout, `/login`, `/register`.
  - `(protected)` — signed-in customer routes: `/account`, `/checkout`,
    `/orders/[id]`.
  - `dashboard/` — merchant back office (orders, menu, tables, metrics,
    payouts, store settings).
  - `courier/` — courier delivery pool and order detail.
  - `admin/` — platform administration (stores, users, payouts, metrics).
  - `api/webhooks/wompi` and `api/webhooks/mercadopago` — payment
    notifications. Most other writes use server actions.
- **`lib/`** holds all business logic as small, mostly pure, unit-tested
  modules (`lib/orders`, `lib/payments`, `lib/payouts`, `lib/push`,
  `lib/tables`, `lib/subdomain`, `lib/routing`, …); components stay thin and
  call into `lib/` or server actions.
- **Server actions** follow one pattern throughout: `'use server'`, a zod
  `safeParse` on the input, `supabase.auth.getUser()` re-authentication,
  `console.error` on the raw error with a Spanish message returned to the
  UI, `revalidatePath`, and `{ ok: true }` on success. See
  `app/dashboard/actions.ts` and `app/(protected)/account/actions.ts`.
- **RLS model**: every table has row level security enabled; policies grant
  the minimum each actor needs (owner reads their own store, customer reads
  their own orders and addresses, etc.). A handful of security-definer helper
  functions (`is_admin`, `owns_store`, …) back the policies. Privileged
  server-side work (courier address lookups, admin actions, the webhook) uses
  the service-role admin client (`lib/supabase/admin.ts`), which bypasses
  RLS deliberately and only after a role check.
- **Payments**: a small provider registry (`lib/payments/index.ts`) maps a
  `payment_method` to a `PaymentProvider` (`createPayment` /
  `verifyPayment`). `cash` and `mock` always work; `wompi` and
  `mercadopago` activate once their server secrets are set and
  `ONLINE_PAYMENTS_ENABLED` is on. The Wompi webhook
  (`app/api/webhooks/wompi/route.ts`) verifies the event checksum, stores it
  in `payment_events` for idempotency and audit, and applies status changes
  through a small state machine (`lib/payments/transitions.ts`) that refuses
  to downgrade a `paid` order. The order page also reconciles a pending
  Wompi payment on return, in case the webhook has not arrived yet.
- **Push notifications**: `lib/push/send.ts` sends web push via VAPID keys
  and prunes subscriptions that come back 404/410; hooked into order status
  changes, new orders and courier assignment through `after()` so it never
  blocks the response.
- **PWA**: `app/manifest.ts`, a hand-written `public/sw.js` (network-first
  navigation, falls back to `/offline`), an install prompt component, and
  icons generated by `scripts/icons.mjs`.
- **Subdomains**: `lib/subdomain.ts` is pure and unit-tested;
  `middleware.ts` rewrites `<slug>.<root-domain>` to `/t/<slug>` before the
  role gate runs. `storeUrl()` (`lib/env.ts`, over the pure
  `storePublicUrl()`) builds every store link: `<site>/t/<slug>` by default,
  which opens on any host, and `https://<slug>.<root-domain>` only when
  `NEXT_PUBLIC_STORE_SUBDOMAINS=true` and the root is a named domain (never an
  IP or localhost). Table QR codes always use the path form.

## Local setup

1. Install Node 22 (see `.nvmrc`) and run `npm install`.
2. Create a Supabase project and copy `.env.example` to `.env.local`, filling
   in at least the Supabase URL/keys and the two `NEXT_PUBLIC_*` site vars
   (see the [environment variables](#environment-variables) table below).
3. Apply migrations and seed data against that project:
   ```bash
   npm run db:push
   npm run db:seed
   ```
4. Start the dev server: `npm run dev` and open http://localhost:3000.
5. Run `npm run test-accounts` to give the [seed users](#seed-users) their
   passwords, then log in with any of them.

## Environment variables

All variables are read and validated in `lib/env.ts` (public) and
`lib/env.server.ts` / `lib/env.server-schema.ts` (server secrets — every key
there is optional, so the app runs with cash/mock payments and no push
notifications configured at all).

| Name                                   | Scope            | Required                                        | Purpose                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | ---------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_NAME`                 | public           | no (defaults to `Cerquita`)                     | Brand name shown in the UI, metadata and manifest.                                                                                                                                                                                                                                                                                                    |
| `NEXT_PUBLIC_SITE_URL`                 | public           | yes                                             | The site's one public address (`http://<IP>` or `https://<domain>`). Every absolute URL users receive is built from it through `lib/site-url.ts`: redirects, table QR codes, payment return/webhook URLs, referral and store links, sitemap, canonical. Inlined at build time: **change it, then rebuild**.                                           |
| `NEXT_PUBLIC_ROOT_DOMAIN`              | public           | yes                                             | Root domain for store subdomains (e.g. `tienda.app`); use `localhost` in local dev to disable subdomain routing.                                                                                                                                                                                                                                      |
| `NEXT_PUBLIC_STORE_SUBDOMAINS`         | public           | no (`true`/`false`, defaults to off)            | Link stores as `https://<slug>.<root domain>`. Turn on only with wildcard DNS and a wildcard certificate; off, links use `<site>/t/<slug>`.                                                                                                                                                                                                           |
| `NEXT_PUBLIC_SUPABASE_URL`             | public           | yes                                             | Supabase project URL.                                                                                                                                                                                                                                                                                                                                 |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public           | one of this or the anon key                     | Supabase publishable (new-style) key for browser/SSR clients.                                                                                                                                                                                                                                                                                         |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`        | public           | one of this or the publishable key              | Legacy Supabase anon JWT, used as a fallback.                                                                                                                                                                                                                                                                                                         |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`         | public           | no                                              | VAPID public key; enables the push subscription UI on the client.                                                                                                                                                                                                                                                                                     |
| `NEXT_PUBLIC_ENABLE_SW`                | public           | no (`true`/`false`, defaults to off)            | Set to `true` to register the service worker outside production (e.g. to test push/offline locally).                                                                                                                                                                                                                                                  |
| `SUPABASE_SECRET_KEY`                  | server           | one of this or the service-role key             | Supabase secret (new-style) key for the admin client.                                                                                                                                                                                                                                                                                                 |
| `SUPABASE_SERVICE_ROLE_KEY`            | server           | one of this or the secret key                   | Legacy Supabase service-role JWT, used as a fallback.                                                                                                                                                                                                                                                                                                 |
| `SUPABASE_DB_URL`                      | server (tooling) | yes, for `db:*` scripts                         | Direct Postgres connection string used by `scripts/db.mjs` (push/seed/types), read from `.env.local` or the environment; never used by the app itself.                                                                                                                                                                                                |
| `PAYMENT_PROVIDER`                     | server           | no (defaults to cash-only)                      | Selects the simulated gateway: `mock` keeps `lib/payments/mock.ts` available **in production too**, where it approves every charge instantly and no money moves. Correct for a demo, catastrophic if copied by accident — the server logs `startup.mock_payments_live` at error level on every boot while it is set. Use `cash` or `wompi` otherwise. |
| `ONLINE_PAYMENTS_ENABLED`              | server           | no (`true`/`false`, defaults to off)            | Lets customers pay their orders online. Off or absent, the checkout offers cash and the server refuses Wompi and Mercado Pago even with every key set; webhooks of earlier payments keep working. Restart after changing it, and rebuild so the static pages follow.                                                                                  |
| `WOMPI_PUBLIC_KEY`                     | server           | no (all four required together to enable Wompi) | Wompi public key (`pub_test_…` / `pub_prod_…`), also picks sandbox vs. production.                                                                                                                                                                                                                                                                    |
| `WOMPI_PRIVATE_KEY`                    | server           | no                                              | Wompi private key, used to query transaction status.                                                                                                                                                                                                                                                                                                  |
| `WOMPI_EVENTS_SECRET`                  | server           | no                                              | Verifies the webhook checksum sent by Wompi.                                                                                                                                                                                                                                                                                                          |
| `WOMPI_INTEGRITY_SECRET`               | server           | no                                              | Signs the Web Checkout integrity hash.                                                                                                                                                                                                                                                                                                                |
| `VAPID_PRIVATE_KEY`                    | server           | no (required with the two below to enable push) | VAPID private key used to sign push payloads.                                                                                                                                                                                                                                                                                                         |
| `VAPID_SUBJECT`                        | server           | no                                              | `mailto:` contact required by the push protocol.                                                                                                                                                                                                                                                                                                      |
| `SENTRY_DSN`                           | server           | no (error reporting is off until it is set)     | Sentry DSN (`https://<key>@<host>/<projectId>`); with none set the SDK is never loaded and `logger.error` only writes its JSON line.                                                                                                                                                                                                                  |
| `SENTRY_ENVIRONMENT`                   | server           | no (defaults to `NODE_ENV`)                     | Label attached to reported errors, to tell staging from production in Sentry.                                                                                                                                                                                                                                                                         |
| `CRON_SECRET`                          | server           | no (the weekly close is off until it is set)    | Lets `scripts/cierre-semanal.sh` call `POST /api/cron/weekly-close`. At least 32 characters (`openssl rand -hex 32`); a shorter one is refused.                                                                                                                                                                                                       |
| `RESEND_API_KEY`                       | server           | no (no emails until it is set)                  | Resend key used to email each owner their weekly payout and the admins the report of the close.                                                                                                                                                                                                                                                       |
| `OSRM_BASE_URL`                        | server           | no (defaults to the public OSRM demo server)    | Base URL of an OSRM instance for delivery routing/ETA.                                                                                                                                                                                                                                                                                                |
| `ROUTING_PROVIDER`                     | server           | no (defaults to `osrm`)                         | `osrm`, `ors` or `haversine`; falls back to `haversine` automatically on failure.                                                                                                                                                                                                                                                                     |
| `ORS_API_KEY`                          | server           | no (only used when `ROUTING_PROVIDER=ors`)      | OpenRouteService API key.                                                                                                                                                                                                                                                                                                                             |
| `TZ`                                   | server           | no, but effectively required in production      | IANA time zone used for date-only logic (payout periods, the today/7d/30d metrics windows). A Lightsail instance defaults to UTC, which files every Colombian order placed after 19:00 under the next day. Set `America/Bogota`.                                                                                                                      |
| `TZ`                                   | process          | no, but recommended (`America/Bogota`)          | Node's runtime time zone; date-only logic (payout periods, "today" metrics) is computed in local time, so this decides what "today" means.                                                                                                                                                                                                            |

## Scripts

| Script                            | Purpose                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Start the dev server (Turbopack).                                                                                                                                                   |
| `npm run dev:lan`                 | Dev server reachable from other devices on the network (see [Testing on a phone](#testing-on-a-phone)).                                                                             |
| `npm run dev:https`               | Same, over HTTPS with a self-signed certificate — required for geolocation on a phone.                                                                                              |
| `npm run build`                   | Production build (Turbopack).                                                                                                                                                       |
| `npm run start`                   | Start the production server after a build.                                                                                                                                          |
| `npm run lint`                    | ESLint.                                                                                                                                                                             |
| `npm run typecheck`               | `tsc --noEmit`.                                                                                                                                                                     |
| `npm test` / `npm run test:watch` | Unit tests (Vitest).                                                                                                                                                                |
| `npm run test:e2e`                | End-to-end tests (Playwright); starts the dev server automatically.                                                                                                                 |
| `npm run db:push`                 | Apply pending migrations in `supabase/migrations/` to `SUPABASE_DB_URL`.                                                                                                            |
| `npm run db:seed`                 | Run `supabase/seed.sql` against `SUPABASE_DB_URL` (idempotent).                                                                                                                     |
| `npm run db:types`                | Regenerate `types/database.ts` (requires Docker locally; otherwise keep the hand-maintained file in sync by hand).                                                                  |
| `npm run db:config`               | Push `supabase/config.toml` (auth settings, templates) to a hosted project. Refuses a local `site_url`; production is configured in the dashboard. See [Auth emails](#auth-emails). |
| `npm run emails`                  | Regenerate the auth email templates in `supabase/templates/` from `scripts/email-templates.mjs`.                                                                                    |
| `npm run push:keys`               | Print a fresh VAPID key pair to paste into `.env.local`. Never writes any file.                                                                                                     |
| `npm run icons`                   | Regenerate the PWA icon set in `public/icons/` from `public/icon.svg`.                                                                                                              |
| `npm run format`                  | Prettier, writes in place.                                                                                                                                                          |

## Database

All schema changes live in `supabase/migrations/`, applied in order by
`npm run db:push`:

1. `20260910000100_extensions_and_enums.sql` — extensions and enum types.
2. `20260910000200_tables.sql` — core tables and indexes.
3. `20260910000300_functions_and_triggers.sql` — auth sync, order lifecycle,
   ratings and geo-search helpers.
4. `20260910000400_rls.sql` — row level security policies for every table.
5. `20260910000500_storage.sql` — storage buckets for store branding/product
   images.
6. `20260910000600_orders_short_code_default.sql` — column default for
   `orders.short_code`.
7. `20260910000700_role_claim.sql` — mirrors `profiles.role` into
   `auth.users.raw_app_meta_data` so middleware can read it from the JWT.
8. `20260912000100_store_tables_token_lookup.sql` — stops exposing table QR
   tokens through the public REST read policy.
9. `20260912000200_payment_events.sql` — Wompi webhook event log, used for
   idempotency and audit.
10. `20260912000300_push_subscriptions.sql` — web push subscription storage.
11. `20260912000400_payouts_unique_period.sql` — uniqueness guard so
    generating payouts twice for the same store/period is a no-op.
12. `20260912000500_store_theme_v2.sql` — the second-generation store theme
    column (see `docs/DESIGN.md`).
13. `20260912000600_realtime_stores.sql` — publishes `stores` on the realtime
    channel.
14. `20260919000100_restrict_signup_role.sql` — `handle_new_user()` no longer
    accepts `admin` from the signup payload. See
    [Signup roles and admin access](#signup-roles-and-admin-access).
15. `20260919000200_payment_events_applied_at.sql` — `payment_events.applied_at`
    plus a partial index of unapplied events, so a webhook whose order update
    failed is re-applied on Wompi's retry instead of being swallowed as a
    duplicate. Run the audit below **before** applying it. See
    [Unapplied gateway events](#unapplied-gateway-events).
16. `20260919000300_rate_limits.sql` — shared fixed-window counters plus
    `consume_rate_limit()`, the single statement the limiter uses so two
    concurrent requests cannot both pass a limit of one. See
    `lib/rate-limit/`.
17. `20260919000400_refunds.sql` — the `refunds` table: the bookkeeping record
    that money went back to a customer. See [Refunds](#refunds).
18. `20260919000500_money_transactions.sql` — `record_refund()` and
    `generate_payouts()`, so each money path is one transaction instead of
    several sequential writes. Run the audit below **before** applying it.
    See [Money is written in one transaction](#money-is-written-in-one-transaction).

### Money is written in one transaction

Recording a refund and generating a payout period each used to be several
writes issued one after another from a server action. PostgREST gives every
call its own transaction, so any interruption between them left money state
that disagreed with itself:

- a refund row committed on an order that still read as `paid`, which payout
  generation then settled in full;
- a payout that carried a refund's deduction without recording that it had,
  so the same refund was clawed back again every period, forever;
- an orders snapshot read before the refunds were, so a refund recorded in
  that window was both settled in full and closed with no clawback.

`20260919000500_money_transactions.sql` moves both paths into `security
definer` functions — `public.record_refund` and `public.generate_payouts` —
granted to `service_role` only. Each runs as one transaction, reads the state
it decides on inside that transaction, and either commits whole or not at all.
`lib/refunds/record.ts` and `lib/payouts/weekly-close.ts` are thin wrappers
over them.

The cost is that payout eligibility and the reversal rules now exist twice:
in `lib/payouts/` for the app, and in SQL for the transaction. That
duplication is fenced, not tolerated — `lib/payouts/sql.ts` emits every
mirrored fragment, the migration embeds it between `codegen:` markers, and
`tests/payouts-sql-drift.test.ts` fails the build when the two disagree. The
same arrangement keeps the `refunds` check constraints and
`lib/refunds/vocabulary.ts` in step. **Never hand-edit a generated block:**
change the rule in `lib/`, run the test, paste its output in.

Before applying it, read out whatever the old shape already left behind — the
script is read-only:

```bash
psql "$SUPABASE_DB_URL" -f scripts/audit-refund-consistency.sql
```

An empty result means every refund agrees with its order and every pending
clawback is still genuinely owed. A `refund_without_refunded_order` row is the
expensive one: the sale is being settled in full although the money went back.
Neither finding is safe to fix automatically; the script explains what each
one means and what the fix is.

### Refunds

A merchant (`/dashboard`, on the order) or an admin (`/admin/payments`) can
record that money went back to a customer. The record moves the order to
`payment_status = refunded`, which drops it from metrics and from payout
eligibility, and — when the period was already settled — carries a negative
adjustment into the next generated period rather than editing the immutable
settled row (`lib/payouts/reversal.ts`).

**Refunds are bookkeeping only: no payment provider is called.** That is a
decision, not an omission — see
[Known limitations](#known-limitations) and the reasoning in
`lib/refunds/gateway.ts`. Full refunds only; the unique index on
`refunds.order_id` enforces it, because `payment_status` has no partial state.

### Unapplied gateway events

`20260919000200_payment_events_applied_at.sql` stamps every pre-existing
`payment_events` row as applied. It has to: those rows were handled by a
version of the webhook that answered 200 even when the orders-UPDATE failed,
so a real success and a silently lost one look identical, and leaving them
NULL would make Wompi's next replay re-run months of history.

That default is correct, but it also erases the only trace of anything that
never applied. Read it out first — the script is read-only:

```bash
psql "$SUPABASE_DB_URL" -f scripts/audit-unapplied-events.sql
```

An empty result means every stored event agrees with its order. A
`approved not paid` row is the expensive one: the gateway charged the customer
and the order never became `paid`. Reconcile those against Wompi by hand
before migrating; nothing about them is fixed automatically.

The same query stays useful afterwards — it is the operational report the
partial index on `applied_at IS NULL` exists to serve.

`/admin/payments` is the continuous version of it: every event whose
`applied_at` is still NULL, oldest first, with why it never applied and — when
the order took money — a button to record a refund. The list is capped at 200
rows; the screen also shows the untruncated total and says plainly how many
are not on the page, because a capped list that looks complete is how a
backlog of thousands gets read as exactly 200. What falls off the cap is the
newest events, which reappear on their own as they age; the oldest never
disappear.

### Signup roles and admin access

`POST /auth/v1/signup` is a public Supabase endpoint: anything a client puts in
its `data` object lands in `auth.users.raw_user_meta_data`, bypassing the
server action and the `REGISTER_ROLES` schema in `lib/validations/auth.ts`
entirely. `handle_new_user()` therefore accepts only `customer`, `merchant`
and `courier`; anything else, `admin` included, resolves to `customer`.

`admin` is granted only by an existing admin, through an UPDATE on
`public.profiles` guarded by `protect_profile_role()`.

The migration deliberately does not demote existing rows — that could lock the
platform owner out. Review them instead:

```bash
psql "$SUPABASE_DB_URL" -f scripts/audit-admins.sql
```

The script is read-only. A row whose `signup_requested_role` is `admin` was
self-granted at signup and should be demoted after confirming with the owner.

`supabase/seed.sql` is safe to re-run (fixed UUIDs, `on conflict do
nothing`). Seeded users start with an unknown random
password. `npm run test-accounts` gives each one a new password and saves the
list to a file on your desktop; it also moves accounts created by older seeds
off `tienda.app`, a domain that belongs to someone else. Set `E2E_PASSWORD`
(at least 8 characters) for that command and for `npm run test:e2e` to run the
end-to-end suite.

| Email                                                   | Role     | Notes                               |
| ------------------------------------------------------- | -------- | ----------------------------------- |
| `admin@cerquita.online`                                 | admin    | Platform administrator.             |
| `owner1@cerquita.online` … `owner6@cerquita.online`     | merchant | Each owns one seeded store.         |
| `cliente1@cerquita.online` … `cliente3@cerquita.online` | customer | Seeded addresses and order history. |
| `courier1@cerquita.online`, `courier2@cerquita.online`  | courier  | Assigned to some seeded deliveries. |

## Auth emails

Confirmation, password recovery, magic link, email change, invite and
reauthentication emails use the branded Spanish templates in
`supabase/templates/`, declared under `[auth.email.template.*]` in
`supabase/config.toml`. Every link is built as
`{{ .SiteURL }}/auth/callback?token_hash=…&type=…` (plus a `next` for
recovery, invite and email change), so it is verified server-side by our own
callback and works from any device or browser (not only the one that signed
up). The templates deliberately never link to `{{ .RedirectTo }}`: it silently
falls back to the bare Site URL when the app's redirect is not allow-listed,
which would produce a malformed link. The sign-up email only carries it as a
last `redirect_to` parameter, from which the callback takes a same-site path.
A stale or reused link lands on `/login?error=expired` with a clear message;
"Reenviar correo" is on the register page and on the login of an unconfirmed
account.

- The templates are generated from one shared layout by
  `npm run emails` (`scripts/email-templates.mjs`); edit the script, not the
  HTML. Local Supabase (`npx supabase start`) reads them from `config.toml`
  and delivers every email to Mailpit at http://127.0.0.1:54324.
- **Hosted project (production):** `npm run auth:setup` connects it. It asks
  for each key, shows the current state, and saves the Site URL, the redirect
  list, the six templates, the SMTP sender and, optionally, SMS sign-in; then
  it sends a test email. Not `npm run db:config`: `config.toml` is the _local_
  stack's config. Beforehand:
  1. Run `npm run test-accounts` (the setup refuses to continue while the
     seeded admin is on `tienda.app`).
  2. **Resend**: add `cerquita.online` (https://resend.com/domains), copy its
     DNS records to Cloudflare and wait for "Verified"; then create an API key
     with sending access. Without it, Supabase's built-in sender only writes to
     the project's team: sign-ups fail and nobody can confirm an account or
     reset a password.
  3. **Twilio Verify** (optional, paid): create a Verify service. The SMS tab
     appears on the login page by itself within five minutes.
- In the Supabase dashboard (Authentication → URL Configuration) the **Site
  URL** must be the canonical app URL (the same value as
  `NEXT_PUBLIC_SITE_URL`, e.g. `https://cerquita.online`): every email link is
  built from it. The
  **Redirect URLs** allow-list must still include every host you open the app
  from, e.g. `http://localhost:3000/**`, `http://127.0.0.1:3000/**` and your
  LAN address (`http://192.168.1.16:3000/**`), plus the production one
  (`https://cerquita.online/**`), so
  OAuth and the stock `ConfirmationURL` path can return there.
- Redirects issued by the app (`/auth/callback`, sign-out, the middleware
  gate) are built from the browser's `Host`/`X-Forwarded-*` headers via
  `lib/http/request-origin.ts`, never from the server bind address, so
  `next dev -H 0.0.0.0` and reverse proxies keep the session cookies on the
  host the user is actually on. The header is allow-listed: only the
  `NEXT_PUBLIC_SITE_URL` host is accepted in production, plus loopback and
  private LAN hosts outside production; anything else falls back to
  `NEXT_PUBLIC_SITE_URL`.

## Testing

- **Unit tests** (`npm test`): Vitest + Testing Library, colocated under
  `tests/*.test.ts`. Pure `lib/` modules are developed test-first.
- **End-to-end tests** (`npm run test:e2e`): Playwright, chromium only,
  against the dev server and the seeded Supabase project (see
  `playwright.config.ts`; set `PLAYWRIGHT_BASE_URL` to target another
  environment). `e2e/fixtures.ts` centralizes seeded-user login. Specs run
  against remote, shared seed data and are written to tolerate pre-existing
  rows (no exact-count assertions).
  - `checkout.spec.ts` — pickup order with the mock card, and the anonymous
    checkout redirect.
  - `storefront.spec.ts` — home page store listing and a store page's menu
    and cart.
  - `table-order.spec.ts` — anonymous QR entry, a cash table order, and the
    guest tracking page.
  - `merchant-kanban.spec.ts` — the order board renders and, when a pending
    order exists at run time, a merchant can accept it.
  - `admin.spec.ts` — an admin reaches `/admin/stores`; a non-admin is
    redirected away from `/admin`.

## Deployment runbook

1. **Supabase**: create a project, then run `npm run db:push` and
   `npm run db:seed` (or your own data) against it with `SUPABASE_DB_URL`
   set to that project's connection string.
2. **AWS Lightsail** (the production host). The app
   builds with `output: 'standalone'`:
   - Node 22 on the instance; check out the `main` branch.
   - Run `bash scripts/deploy-lightsail.sh` from the repo on the instance. Before
     building it checks that `NEXT_PUBLIC_SITE_URL` matches the instance's
     public IP and offers to fix it (with a backup): a Lightsail instance
     without a static IP gets a new public IP when it stops, and a build with
     the old one sends every redirect, QR code and payment URL there. The
     app answers only on that address: the middleware redirects visitors who
     arrive on another public host (the bare IP, a test name) to the same
     path there, and logs `site_url.host_mismatch` once.
   - Set every environment variable from the table above **before building**:
     `NEXT_PUBLIC_*` values are inlined at build time, so a build made with
     `NEXT_PUBLIC_SITE_URL=http://localhost:3000` prints table QR codes and
     auth redirects that point at localhost. At minimum: the public Supabase
     vars, `NEXT_PUBLIC_SITE_URL` (`https://` + your domain),
     `NEXT_PUBLIC_ROOT_DOMAIN`, the `NEXT_PUBLIC_LEGAL_*` identity, a real
     `PAYMENT_PROVIDER` (never `mock`) and `TZ=America/Bogota`.
   - Build and assemble: `npm ci && npm run build`, then
     `cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/`.
   - Run `node .next/standalone/server.js` under a supervisor (systemd or
     pm2) with `PORT=3000` and `HOSTNAME=127.0.0.1`, server-side secrets in
     the service environment.
   - Put Nginx in front with TLS (Let's Encrypt). It must **overwrite**, not
     append, the client address (`proxy_set_header X-Forwarded-For
$remote_addr;`), plus `Host $host` and `X-Forwarded-Proto $scheme`:
     rate limits (`lib/http/client-ip.ts`) and redirect origins
     (`lib/http/request-origin.ts`) trust these headers.
3. **Wildcard subdomains** (optional): point `*.<root-domain>` at the
   instance and issue a wildcard certificate (DNS challenge) so
   `<slug>.<root-domain>` resolves to the app and the middleware rewrite in
   `lib/subdomain.ts` takes over. Nothing depends on it: table QR codes and
   share links use the `/t/<slug>` path, which works on the apex domain.
4. **Wompi**: in the Wompi dashboard, set the events webhook URL to
   `https://<site>/api/webhooks/wompi` and the redirect URL to your site;
   copy the public/private/events/integrity keys into the matching
   `WOMPI_*` environment variables.
5. **Web push**: run `npm run push:keys` locally and paste the resulting
   `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (plus a
   `VAPID_SUBJECT` of `mailto:you@example.com`) into the deployment's
   environment variables.
6. **Icons**: run `npm run icons` once and commit the generated files in
   `public/icons/` if you changed `public/icon.svg`.
7. **CI and branches**: `.github/workflows/ci.yml` runs typecheck, lint, unit
   tests and a build with dummy public env values on every push/PR. Work
   lands on `develop` and reaches `main` through a pull request once CI is
   green. A push to `main` that passes CI is then deployed automatically
   (`scripts/deploy-auto.sh`, set up once with
   `docs/DESPLIEGUE-AUTOMATICO.md`); without that setup the job is skipped.
8. **Health check**: point uptime monitoring at `GET /api/health`. It answers
   `200 {"status":"ok"}` when Supabase is reachable and
   `503 {"status":"degraded"}` when it is not, plus the app version and the
   timestamp of the probe. It is never cached and never includes environment
   values or error text — failures are logged server-side.

### Security headers

`next.config.ts` sends HSTS for two years (`lib/http/hsts.ts`): the apex
only, plus `includeSubDomains` once `NEXT_PUBLIC_STORE_SUBDOMAINS=true`
(which already requires a wildcard certificate). `preload` is never added
automatically; submitting the domain to the preload list is a manual
decision. It also sends
`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and a
`Permissions-Policy` that keeps `geolocation` on our own origin (the address
picker and the courier board need it) and denies everything else.

The Content-Security-Policy ships as **`Content-Security-Policy-Report-Only`
and must stay that way** until a reporting period proves it is complete. The
app loads OpenStreetMap tiles, Supabase REST/realtime, two routing providers
and Wompi, and writes inline styles for per-store theming, so an enforcing
policy that is almost right still breaks storefronts in production.

## Phase log

1. **Phase 1** — Foundations: schema, RLS, auth, roles, base UI kit and
   design tokens.
2. **Phase 2** — Storefront and ordering: store theming, menu/product
   browsing, cart, delivery/pickup checkout with mock payments, live order
   tracking.
3. **Phase 3** — Merchant back office: onboarding, menu management, the
   order Kanban board, store settings.
4. **Phase 4** — Courier and table ordering: courier delivery pool and
   flow, table QR entry point and dine-in ordering, ratings.
5. **Phase 5** — Production: Wompi payments and hardening (webhook,
   reconciliation, transition safety), web push notifications and PWA
   installability, store subdomains, the admin area (stores, users,
   payouts, metrics) and payout generation, e2e coverage across every role,
   this README, and CI.

## Known limitations

- Couriers read customer addresses through the service-role admin client
  (`lib/courier/server.ts`) rather than RLS, because a courier is not the
  address owner; access is scoped to orders assigned to (or poolable by)
  that courier at the application layer, not by a row policy.
- Date-only logic (payout periods, "today"/"7d"/"30d" metrics windows) uses
  the server's local time zone (`lib/dates.ts`), so the deployment's `TZ`
  environment variable determines what "today" means; it is not computed
  per store or per user.
- Refunds are **bookkeeping only**: recording one writes `public.refunds` and
  moves the order to `refunded`, but no money is sent back through the
  payment provider — the merchant does that themselves (cash, a transfer, the
  Wompi dashboard) and records what they did. `lib/refunds/gateway.ts` is the
  seam where the provider call will go, and it is deliberately empty: Wompi
  documents `/v1/refunds` under a "(Sandbox)" heading with production
  availability unstated, voids are documented for CARD transactions only, and
  PSE/Nequi/Bancolombia Transfer refundability is unverified. Shipping a
  success path nobody has seen, on the one flow where being wrong leaves the
  customer's money in neither party's hands, is worse than recording the truth
  and saying so.
- Refunds are full refunds only. `payment_status` has no partial state, so a
  partially refunded order could not be represented; the unique index on
  `refunds.order_id` enforces it.
- Payout eligibility and the refund-reversal rules exist in TypeScript
  (`lib/payouts/`) and again in SQL inside `public.generate_payouts`, because
  the decisions have to be made inside the transaction that writes them. The
  duplication is held in place by generated blocks and a drift test rather
  than by discipline — see
  [Money is written in one transaction](#money-is-written-in-one-transaction).
- `types/database.ts` is hand-maintained; there is no CI check that it
  matches the live schema, so a migration author must update it in the same
  change.
- An abandoned online checkout (the customer never finishes paying) leaves
  the order as `pending` with `payment_status = pending` until the merchant
  rejects it from the Kanban. `closeAbandonedPayments`
  (`lib/payments/abandoned.ts`) would cancel it, but nothing runs it yet.
  Payment links close by themselves (Wompi after 30 minutes, Mercado Pago
  after 60), but a payment already under way can still be approved later.
  A payment approved more than 60 minutes after the order was placed leaves
  the order paid and `cancelled`, with the refund due listed in
  `/admin/payments`; an order scheduled for later is still accepted. Within
  those 60 minutes, an approval on an order cancelled by a declined attempt
  reopens it as `pending` and notifies the merchant again, if the store can
  still take it and the customer has not ordered there again; otherwise that
  refund is due too.

# RESTAURANTE-MIO

## Testing on a phone

`npm run dev:lan` serves the app on your local network, so a phone on the same
Wi-Fi can open `http://<your-lan-ip>:3000`.

**Geolocation will not work over that URL.** Browsers expose
`navigator.geolocation` only in a secure context — HTTPS, or `localhost`. On a
plain `http://192.168.x.x` address the phone reports the location permission as
blocked however the device is configured, so the app correctly shows "No tienes
acceso a GPS en este dispositivo" and falls back to searching the address by
hand.

To exercise the GPS path on a real phone, serve over HTTPS:

```bash
npm run dev:https
```

Next generates a self-signed certificate on first run. The phone will warn that
the certificate is untrusted — accept it once, then `https://<your-lan-ip>:3000`
is a secure context and "Usar mi ubicación" works.

The same applies in production: the site must be served over HTTPS for
geolocation, push notifications and the service worker to function.
