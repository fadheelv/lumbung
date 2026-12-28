# Lumbung

**Offline-first cash book and stock ledger for Indonesian village cooperatives.**
*Buku kas dan stok koperasi desa yang tetap jalan tanpa internet.*

Village cooperatives (Kopdes Merah Putih) are expected to report daily operations through digital systems, but
many sit on unstable connections and are run by first-time administrators. Lumbung lets a cashier keep selling
with no signal, syncs safely when the phone reconnects, and keeps a ledger that cannot be silently edited.

> Status: MVP foundation. Not yet field-tested. Demo data is fictional.

## What it does

| Role | Can do |
|---|---|
| Kasir (cashier) | Record sales in ≤3 taps, offline or online |
| Bendahara (treasurer) | Purchases, stock counts, opening balances (cash, savings, stock), member savings, expenses, reversals, products and members, monthly export |
| Ketua (chair) | Read-only dashboard: active days, cash, low stock, anomalies, audit log |

## Architecture

```
 Phone (PWA)                                   Server
 ┌───────────────────────────┐   push (batched, idempotent)   ┌──────────────────────────┐
 │ React UI                  │ ─────────────────────────────▶ │ NestJS API               │
 │ IndexedDB (Dexie)         │                                │  per-coop advisory lock  │
 │  outbox  ← every tx first │ ◀───────────────────────────── │  double-entry journal    │
 │  synced tx, products      │   pull (by server_seq cursor)  │ PostgreSQL               │
 │ Service worker (app shell)│                                │  append-only triggers    │
 └───────────────────────────┘                                └──────────────────────────┘
```

```
apps/api        NestJS + Drizzle ORM + PostgreSQL
apps/web        React + Vite PWA + Dexie (IndexedDB) + Tailwind
packages/shared Zod schemas, journal rules, roles — used by both sides
```

## Guarantees, and the tests that prove them

| Guarantee | How | Test |
|---|---|---|
| A sale sent twice is recorded once | Device-generated UUIDv7 is the idempotency key; payload hash detects id reuse | `api.spec.ts` › idempotent, 20 concurrent retries |
| Pull never skips a row | Writes serialised per cooperative (`pg_advisory_xact_lock`), cursor is `server_seq`, never the device clock | `api.spec.ts` › pages without gaps |
| Books always balance | Journal built in shared code **and** a deferred constraint trigger checks debit = credit at COMMIT | `domain.test.ts`, `api.spec.ts` › unbalanced journal refused |
| History cannot be rewritten | `UPDATE`/`DELETE` blocked by triggers; corrections are `REVERSAL` entries with a reason, once per transaction | `api.spec.ts` › blocks UPDATE and DELETE |
| Cooperative A never sees B | Every query scoped by the token's `cooperativeId`; foreign ids rejected without leaking existence | `api.spec.ts` › tenant isolation |
| Roles enforced on the server | Route guards + per-transaction-type permission map | `api.spec.ts` › roles |
| A shelf is counted once | `OPENING_STOCK` adds quantities with no journal, once per product until reversed, checked under the same lock | `api.spec.ts` › opening stock |
| Opening savings are not counted as extra cash | `OPENING_SAVING` moves opening equity to member savings and never touches cash; once per member | `api.spec.ts` › opening balances |
| A stock count is right even if it syncs late | The phone sends what is on the shelf; the server compares it with the book at the time of the count, under the lock, and flags earlier sales that arrive afterwards | `api.spec.ts` › stock count |
| Offline conflicts are surfaced, not lost | Two phones overselling are both accepted; negative stock/savings appear on the dashboard | `api.spec.ts` › flags negative stock |
| A bad item never blocks the queue | Per-item validation and DB transaction; permanent vs. temporary rejection | `sync.test.ts`, `api.spec.ts` |

Money is stored as integer rupiah. CSV export is UTF-8 with BOM and neutralises spreadsheet formula injection.

## Run it

Requirements: Node 22, pnpm 10, PostgreSQL 16 (or Docker).

```bash
pnpm install
pnpm --filter @lumbung/shared build

# database
docker compose up -d db                 # or use your own Postgres
cp apps/api/.env.example apps/api/.env  # set JWT_SECRET
pnpm --filter @lumbung/api db:migrate
pnpm --filter @lumbung/api db:seed      # fictional demo cooperative
pnpm --filter @lumbung/api db:seed:activity  # optional: two weeks of fictional sales, restocks, savings (dev only)

pnpm dev:api                            # http://localhost:3000
pnpm dev:web                            # http://localhost:5173
```

Demo logins: `kasir`, `bendahara`, `ketua`, password `lumbung-demo` (override with `SEED_PASSWORD`).

To try offline mode: log in once, open DevTools → Network → Offline, record a few sales, go back online.

### Tests

```bash
createdb lumbung_test        # API tests run against a real Postgres (see apps/api/.env.test)
pnpm test                    # shared unit tests, web sync engine tests, API integration tests
```

## API

| Method | Path | Role |
|---|---|---|
| POST | `/auth/login` | public; failed attempts limited per user+IP, per user and per IP (429) |
| POST | `/sync/push` | any (types limited per role) |
| GET | `/sync/pull?since=&limit=` | any |
| GET/POST/PATCH | `/products` | read: any · write: bendahara |
| GET/POST/PATCH | `/members` | read: any · write: bendahara |
| GET | `/reports/dashboard?days=` | bendahara, ketua |
| GET | `/reports/monthly.csv?month=YYYY-MM` | bendahara, ketua |
| GET | `/audit-logs` | bendahara, ketua |
| GET | `/health` | public |

## Decisions

- [ADR-001 Offline sync and cursors](docs/adr/001-offline-sync.md)
- [ADR-002 Append-only double-entry ledger](docs/adr/002-append-only-ledger.md)
- [ADR-003 Stack](docs/adr/003-stack.md)

## Out of scope for the MVP

Loans and interest, digital payments, direct SIMKOPDES integration, native apps, AI features,
PDF export (CSV opens in Excel today). Member data is deliberately minimal: no NIK (UU PDP).

## Roadmap

See the product and technical plan. Next: field interviews with cooperative staff, then a two-week pilot
measuring lost/duplicate transactions (target 0), time-to-first-sale for a new user (target < 5 min),
and active days (target ≥ 10 of 14).
