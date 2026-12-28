# ADR-001: Offline sync with an outbox, idempotent push, and server-sequence pull

Status: accepted · 2026-12

## Context
Cashiers must record sales with no signal. Phones retry when the network flickers, so the server will see
the same request more than once. Phone clocks are often wrong.

## Decision
1. **Outbox first.** Every transaction is written to IndexedDB with a UUIDv7 generated on the device before any network call.
2. **Idempotent push.** The UUID is the primary key. A known id with the same content returns `duplicate`;
   a known id with different content (compared via a canonical SHA-256 hash) is rejected. Each item is processed in its own DB
   transaction so one bad item cannot block the queue. Rejections are `permanent` (human must look) or temporary (retry later).
3. **Pull by server sequence.** Devices ask for `server_seq > cursor`. To make that safe, writes are serialised per cooperative with
   `pg_advisory_xact_lock(hashtextextended(cooperative_id, 0))`, so sequence values commit in order within a cooperative and a
   reader can never see seq 11 before seq 10 commits.
4. **Conflicts.** Ledger entries never conflict: they only append. Two phones overselling the same product offline are both
   accepted; the dashboard flags negative stock for the treasurer. Master data (products) is online-only and last write wins,
   with before/after in the audit log.

## Consequences
- Writes within one cooperative are serialised. At village scale (tens of transactions per hour) this is not a bottleneck;
  revisit if a single tenant ever needs hundreds of writes per second.
- Offline stock is advisory, not enforced. This is intentional: refusing a sale that already happened loses data.
