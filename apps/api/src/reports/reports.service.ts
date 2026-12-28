import { Inject, Injectable } from "@nestjs/common";
import { ACCOUNTS, LATE_ENTRY_DAYS, LATE_ENTRY_LOOKBACK_DAYS, type AccountKey } from "@lumbung/shared";
import { sql } from "drizzle-orm";
import type { AuthUser } from "../common/auth-user";
import { DB, type Db } from "../db/db";
import { daysIn, reportPeriod } from "./period";

const TZ = "Asia/Jakarta";

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Neutralise spreadsheet formula injection and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async dashboard(user: AuthUser, q: { days: number; month?: string }) {
    const coop = user.cooperativeId;
    const { period, previous } = reportPeriod(q);
    const [cash] = (
      await this.db.execute<{ balance: number }>(sql`
        SELECT COALESCE(SUM(debit - credit), 0)::bigint AS balance
        FROM journal_lines WHERE cooperative_id = ${coop} AND account = 'KAS'`)
    ).rows;

    const activity = (
      await this.db.execute<{ day: string; transactions: number; sales: number }>(sql`
        WITH days AS (
          SELECT generate_series(${period.from}::date, ${period.to}::date, interval '1 day')::date AS day
        )
        SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
          COUNT(DISTINCT t.id) FILTER (WHERE t.type NOT IN ('REVERSAL', 'OPENING_STOCK', 'OPENING_CASH', 'OPENING_SAVING', 'STOCK_COUNT'))::int AS transactions,
          COALESCE(SUM(jl.credit - jl.debit), 0)::bigint AS sales
        FROM days d
        LEFT JOIN transactions t
          ON t.cooperative_id = ${coop} AND (t.occurred_at AT TIME ZONE ${TZ})::date = d.day
        LEFT JOIN journal_lines jl ON jl.transaction_id = t.id AND jl.account = 'PENJUALAN'
        GROUP BY d.day ORDER BY d.day`)
    ).rows;

    const stockAlerts = (
      await this.db.execute<{ id: string; name: string; unit: string; stock: number; low_stock_at: number; active: boolean }>(sql`
        SELECT p.id, p.name, p.unit, p.low_stock_at, p.active, COALESCE(SUM(sm.qty_delta), 0)::int AS stock
        FROM products p
        LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.cooperative_id = p.cooperative_id
        WHERE p.cooperative_id = ${coop}
        GROUP BY p.id
        -- A late offline sale can push a deactivated product below zero; that still needs the treasurer.
        HAVING (p.active AND COALESCE(SUM(sm.qty_delta), 0) <= p.low_stock_at) OR COALESCE(SUM(sm.qty_delta), 0) < 0
        ORDER BY stock ASC, p.name`)
    ).rows;

    const negativeSavings = (
      await this.db.execute<{ id: string; member_no: string; name: string; balance: number }>(sql`
        SELECT m.id, m.member_no, m.name, SUM(jl.credit - jl.debit)::bigint AS balance
        FROM journal_lines jl JOIN members m ON m.id = jl.member_id
        WHERE jl.cooperative_id = ${coop} AND jl.account = 'SIMPANAN_ANGGOTA'
        GROUP BY m.id HAVING SUM(jl.credit - jl.debit) < 0`)
    ).rows;

    // Sales recorded long after they supposedly happened: legitimate after a long offline spell,
    // but also how a closed month would be altered, so the treasurer should look.
    const lateEntries = (
      await this.db.execute<{ id: string; type: string; total: number; occurred_at: Date; received_at: Date; created_by: string }>(sql`
        SELECT t.id, t.type, t.total, t.occurred_at, t.received_at, u.name AS created_by
        FROM transactions t JOIN users u ON u.id = t.created_by_id
        WHERE t.cooperative_id = ${coop} AND t.type <> 'REVERSAL'
          AND t.received_at >= now() - make_interval(days => ${LATE_ENTRY_LOOKBACK_DAYS}::int)
          AND t.received_at - t.occurred_at > make_interval(days => ${LATE_ENTRY_DAYS}::int)
        ORDER BY t.received_at DESC LIMIT 20`)
    ).rows;

    // Happened before a shelf was counted but synced after it. The count already saw those goods gone, so the
    // book now subtracts them twice. Only a new count can settle it, and a new count clears this.
    const staleCounts = (
      await this.db.execute<{ id: string; name: string; unit: string; qty: number }>(sql`
        WITH latest AS (
          SELECT DISTINCT ON (sm.product_id) sm.product_id, c.occurred_at, c.server_seq
          FROM transactions c JOIN stock_movements sm ON sm.transaction_id = c.id
          WHERE c.cooperative_id = ${coop} AND c.type = 'STOCK_COUNT'
            AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_id = c.id)
          ORDER BY sm.product_id, c.occurred_at DESC
        )
        SELECT p.id, p.name, p.unit, SUM(sm.qty_delta)::int AS qty
        FROM latest l
        JOIN stock_movements sm ON sm.product_id = l.product_id
        JOIN transactions t ON t.id = sm.transaction_id AND t.server_seq > l.server_seq AND t.occurred_at < l.occurred_at
        JOIN products p ON p.id = l.product_id
        GROUP BY p.id HAVING SUM(sm.qty_delta) <> 0 ORDER BY p.name`)
    ).rows;

    // Refused by the server and still sitting on someone's phone: not recorded, not discarded.
    const rejected = (
      await this.db.execute<{ id: string; data: { reason?: string; type?: string | null; total?: number | null; occurredAt?: string | null }; created_at: Date; actor: string }>(sql`
        SELECT r.entity_id AS id, r.data, r.created_at, u.name AS actor
        FROM audit_logs r JOIN users u ON u.id = r.actor_id
        WHERE r.cooperative_id = ${coop} AND r.action = 'sync.rejected'
          AND r.created_at >= now() - make_interval(days => ${LATE_ENTRY_LOOKBACK_DAYS}::int)
          AND NOT EXISTS (SELECT 1 FROM audit_logs d WHERE d.cooperative_id = r.cooperative_id
                          AND d.action = 'sync.discarded' AND d.entity_id = r.entity_id)
          AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.cooperative_id = r.cooperative_id AND t.id::text = r.entity_id)
        ORDER BY r.created_at DESC LIMIT 20`)
    ).rows;

    // Sales in the window this one is compared with, for an honest "compared with" figure.
    const [prev] = (
      await this.db.execute<{ sales: number }>(sql`
        SELECT COALESCE(SUM(jl.credit - jl.debit), 0)::bigint AS sales
        FROM journal_lines jl JOIN transactions t ON t.id = jl.transaction_id
        WHERE jl.cooperative_id = ${coop} AND jl.account = 'PENJUALAN'
          AND (t.occurred_at AT TIME ZONE ${TZ})::date BETWEEN ${previous.from}::date AND ${previous.to}::date`)
    ).rows;

    // Cash movement in the window, by what caused it. A reversal counts against the kind it cancels.
    // Opening cash is where the book starts, not money that came in.
    const cashByType = (
      await this.db.execute<{ type: string; net: number }>(sql`
        SELECT COALESCE(o.type, t.type) AS type, SUM(jl.debit - jl.credit)::bigint AS net
        FROM journal_lines jl
        JOIN transactions t ON t.id = jl.transaction_id
        LEFT JOIN transactions o ON o.id = t.reverses_id
        WHERE jl.cooperative_id = ${coop} AND jl.account = 'KAS' AND COALESCE(o.type, t.type) <> 'OPENING_CASH'
          AND (t.occurred_at AT TIME ZONE ${TZ})::date BETWEEN ${period.from}::date AND ${period.to}::date
        GROUP BY 1 ORDER BY 2 DESC`)
    ).rows;

    // Best sellers by quantity, net of reversed sales.
    const topProducts = (
      await this.db.execute<{ id: string; name: string; unit: string; qty: number }>(sql`
        SELECT p.id, p.name, p.unit, SUM(-sm.qty_delta)::int AS qty
        FROM stock_movements sm
        JOIN transactions t ON t.id = sm.transaction_id
        LEFT JOIN transactions o ON o.id = t.reverses_id
        JOIN products p ON p.id = sm.product_id
        WHERE sm.cooperative_id = ${coop} AND COALESCE(o.type, t.type) = 'SALE'
          AND (t.occurred_at AT TIME ZONE ${TZ})::date BETWEEN ${period.from}::date AND ${period.to}::date
        GROUP BY p.id HAVING SUM(-sm.qty_delta) > 0
        ORDER BY qty DESC, p.name LIMIT 5`)
    ).rows;

    const [last] = (
      await this.db.execute<{ at: Date | null }>(sql`
        SELECT MAX(received_at) AS at FROM transactions WHERE cooperative_id = ${coop}`)
    ).rows;

    return {
      cashBalance: cash?.balance ?? 0,
      activeDays: activity.filter((d) => d.transactions > 0).length,
      periodDays: daysIn(period),
      month: q.month ?? null,
      previous,
      activity: activity.map((d) => ({
        day: d.day, transactions: d.transactions, sales: Number(d.sales),
      })),
      previousSales: prev?.sales ?? 0,
      cashByType: cashByType.map((r) => ({ type: r.type, net: Number(r.net) })),
      topProducts: topProducts.map((p) => ({ id: p.id, name: p.name, unit: p.unit, qty: Number(p.qty) })),
      lowStock: stockAlerts.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, unit: p.unit, stock: p.stock, lowStockAt: p.low_stock_at })),
      /** Needs the treasurer's attention: offline sales or withdrawals that went below zero. */
      anomalies: {
        negativeStock: stockAlerts.filter((p) => p.stock < 0).map((p) => ({ id: p.id, name: p.name, stock: p.stock })),
        staleCounts: staleCounts.map((p) => ({ id: p.id, name: p.name, unit: p.unit, qty: Number(p.qty) })),
        negativeSavings: negativeSavings.map((m) => ({ id: m.id, memberNo: m.member_no, name: m.name, balance: m.balance })),
        rejectedEntries: rejected.map((r) => ({
          id: r.id,
          type: r.data.type ?? null,
          total: r.data.total ?? null,
          reason: r.data.reason ?? "",
          occurredAt: r.data.occurredAt ?? null,
          rejectedAt: new Date(r.created_at).toISOString(),
          createdBy: r.actor,
        })),
        lateEntries: lateEntries.map((t) => ({
          id: t.id,
          type: t.type,
          total: t.total,
          occurredAt: new Date(t.occurred_at).toISOString(),
          receivedAt: new Date(t.received_at).toISOString(),
          createdBy: t.created_by,
        })),
      },
      lastSyncedAt: last?.at ? new Date(last.at).toISOString() : null,
    };
  }

  async monthlyCsv(user: AuthUser, month: string): Promise<string> {
    const coop = user.cooperativeId;
    const start = `${month}-01`;
    const rows = (
      await this.db.execute<{
        server_seq: number; occurred: string; received: string; type: string; total: number; created_by: string;
        member: string | null; note: string | null; reverses_id: string | null; reversed_by: string | null; id: string;
      }>(sql`
        SELECT t.server_seq, to_char(t.occurred_at AT TIME ZONE ${TZ}, 'YYYY-MM-DD HH24:MI') AS occurred,
          to_char(t.received_at AT TIME ZONE ${TZ}, 'YYYY-MM-DD HH24:MI') AS received,
          t.type, t.total, u.name AS created_by, m.name AS member, t.note, t.reverses_id, r.id AS reversed_by, t.id
        FROM transactions t
        JOIN users u ON u.id = t.created_by_id
        LEFT JOIN members m ON m.id = t.member_id
        LEFT JOIN transactions r ON r.reverses_id = t.id
        WHERE t.cooperative_id = ${coop}
          AND t.occurred_at >= (${start}::date AT TIME ZONE ${TZ})
          AND t.occurred_at < ((${start}::date + interval '1 month') AT TIME ZONE ${TZ})
        ORDER BY t.occurred_at, t.server_seq`)
    ).rows;

    const sums = (
      await this.db.execute<{ account: AccountKey; debit: number; credit: number }>(sql`
        SELECT jl.account, SUM(jl.debit)::bigint AS debit, SUM(jl.credit)::bigint AS credit
        FROM journal_lines jl JOIN transactions t ON t.id = jl.transaction_id
        WHERE jl.cooperative_id = ${coop}
          AND t.occurred_at >= (${start}::date AT TIME ZONE ${TZ})
          AND t.occurred_at < ((${start}::date + interval '1 month') AT TIME ZONE ${TZ})
        GROUP BY jl.account ORDER BY jl.account`)
    ).rows;

    const lines: string[] = [];
    const push = (...cells: unknown[]) => lines.push(cells.map(csvCell).join(","));
    push(`Laporan transaksi ${month}`);
    push("No", "Waktu (WIB)", "Diterima server (WIB)", "Jenis", "Total (Rp)", "Dicatat oleh", "Anggota", "Catatan", "Membatalkan", "Dibatalkan oleh", "ID");
    for (const r of rows) {
      push(r.server_seq, r.occurred, r.received, r.type, r.total, r.created_by, r.member, r.note, r.reverses_id, r.reversed_by, r.id);
    }
    push();
    push("Ringkasan akun", "Kode", "Debit (Rp)", "Kredit (Rp)");
    for (const s of sums) push(ACCOUNTS[s.account].name, ACCOUNTS[s.account].code, s.debit, s.credit);
    // BOM so Excel opens UTF-8 correctly.
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  async auditLog(user: AuthUser, limit: number) {
    return (
      await this.db.execute(sql`
        SELECT a.id, a.action, a.entity, a.entity_id AS "entityId", a.data, a.created_at AS "createdAt", u.name AS actor
        FROM audit_logs a JOIN users u ON u.id = a.actor_id
        WHERE a.cooperative_id = ${user.cooperativeId}
        ORDER BY a.id DESC LIMIT ${limit}`)
    ).rows;
  }
}
