# ADR-002: Append-only double-entry ledger

Status: accepted · 2026-12

## Context
Public trust in cooperative reporting is low, and the main question from oversight is "did this really happen, and who changed it?"

## Decision
- Every money movement produces journal lines (debit/credit) using a small chart of accounts (Kas, Simpanan Anggota, Penjualan,
  Pembelian, Beban Operasional, Modal Awal) and the periodic inventory method. Quantities live separately in `stock_movements`.
- Balances are never stored; they are sums of journal lines, so they can always be recomputed.
- `transactions`, `journal_lines`, `stock_movements` and `audit_logs` reject `UPDATE` and `DELETE` via triggers.
- A deferred constraint trigger checks that each transaction's journal balances at COMMIT, independent of application code.
- Corrections are `REVERSAL` transactions: mirror lines, a mandatory reason, at most one per original (unique constraint),
  and a reversal cannot itself be reversed.
- A cooperative that is already running starts its book with opening entries. Opening cash is debit Kas, credit Modal Awal.
  Opening savings are debit Modal Awal, credit Simpanan Anggota, because that money is already part of the opening cash.
  Modal Awal is therefore opening cash less what members had saved. Opening stock moves quantities only.
- Money is integer rupiah.

## Consequences
- Fixing a typo takes two entries instead of one edit. That is the point.
- Reports must net reversals in, which plain `SUM` over journal lines does automatically.
