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
5. **Stock counts.** A phone's idea of the stock may be missing another phone's sales, so it sends the quantity on the shelf and
   the server computes the difference against the book as of the time of the count. An older count that arrives after a newer one
   is refused. A sale from before the count that syncs after it would be subtracted twice; it is still accepted, and the dashboard
   asks for a new count.
6. **Adding fields to old entries.** Pull only returns what is new, so a device would never learn details the server starts sending
   later. The server sets `details: true` in a pull; a device seeing it for the first time resets its cursor and reads the history
   once more. Rows are keyed by id, so this overwrites and never duplicates. An app that updates before the server just waits.

## Consequences
- Writes within one cooperative are serialised. At village scale (tens of transactions per hour) this is not a bottleneck;
  revisit if a single tenant ever needs hundreds of writes per second.
- Offline stock is advisory, not enforced. This is intentional: refusing a sale that already happened loses data.
- Stock counts are the one place where the phone's clock affects a figure. A badly wrong clock can skew a count; counting again
  corrects it.
