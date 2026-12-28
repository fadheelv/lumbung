import { useMemo, useState, type FormEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ACCOUNTS, buildJournal, buildStockMovements, type BaseTransactionInput, type SavingType, type SyncedTransactionDto, transactionTotal } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { parseRupiah, rp, signed, signedRp, when } from "../lib/format";
import { useLocalStock } from "../lib/use-local-stock";
import { Button, Card, CardTitle, Field, Input, Money, Segmented, Select, Tabs, TotalLine } from "../components/ui";
import { GoodsRows } from "../components/GoodsRows";
import { useToast } from "../components/Toast";
import { dayKey } from "../lib/history";
import { isGoods, keepDraft, loadDraft, newRow, readRows, type GoodsKind, type GoodsRow } from "../lib/goods";

export type Kind = "PURCHASE" | "STOCK_COUNT" | "SAVING_DEPOSIT" | "SAVING_WITHDRAWAL" | "EXPENSE" | "OPENING_CASH" | "OPENING_SAVING" | "OPENING_STOCK";
type Tab = Exclude<Kind, `OPENING_${string}`> | "OPENING";
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "PURCHASE", label: "Pembelian", hint: "Barang dibeli dari pemasok. Stok bertambah, kas berkurang." },
  { value: "SAVING_DEPOSIT", label: "Setor simpanan", hint: "Anggota menabung di koperasi. Kas bertambah." },
  { value: "SAVING_WITHDRAWAL", label: "Tarik simpanan", hint: "Anggota mengambil tabungannya. Kas berkurang." },
  { value: "EXPENSE", label: "Pengeluaran", hint: "Biaya toko seperti listrik atau transport. Kas berkurang." },
  { value: "STOCK_COUNT", label: "Stok opname", hint: "Hitung barang yang ada, lalu cocokkan dengan stok yang tercatat di Lumbung. Pastikan catatan di semua perangkat sudah terkirim dulu." },
  { value: "OPENING_CASH", label: "Saldo awal kas", hint: "Semua uang kas sebelum catatan pertama di Lumbung, termasuk uang simpanan anggota. Cukup sekali." },
  { value: "OPENING_SAVING", label: "Simpanan awal", hint: "Simpanan anggota sebelum pakai Lumbung. Sekali per anggota. Kas tidak bertambah, karena uangnya sudah ikut di saldo awal kas." },
  { value: "OPENING_STOCK", label: "Stok awal", hint: "Barang yang sudah ada sebelum pakai Lumbung. Sekali per produk, kas tidak berubah." },
];
/** The three one-time entries share one tab: they are done in the first week, then hardly ever again. */
const TABS: { value: Tab; label: string }[] = [
  ...KINDS.filter((k): k is (typeof KINDS)[number] & { value: Exclude<Tab, "OPENING"> } => !k.value.startsWith("OPENING_")),
  { value: "OPENING", label: "Data awal" },
];
const OPENINGS: { value: Kind; label: string }[] = [
  { value: "OPENING_CASH", label: "Kas" },
  { value: "OPENING_SAVING", label: "Simpanan anggota" },
  { value: "OPENING_STOCK", label: "Stok" },
];
const SAVING_TYPES: { value: SavingType; label: string }[] = [
  { value: "POKOK", label: "Pokok" }, { value: "WAJIB", label: "Wajib" }, { value: "SUKARELA", label: "Sukarela" },
];
const NO_SAVINGS: Record<SavingType, string> = { POKOK: "", WAJIB: "", SUKARELA: "" };
const COUNT_REASONS = ["Hitung rutin", "Rusak", "Kedaluwarsa", "Hilang", "Salah catat", "Dipakai sendiri"];
const EXPENSE_PRESETS = ["Listrik", "Transport", "Alat tulis", "Kebersihan", "Air"];

function Presets({ options, value, onPick }: { options: string[]; value: string; onPick: (v: string) => void }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {options.map((c) => (
        <button
          type="button" key={c} onClick={() => onPick(c)}
          className={`min-h-10 rounded-lg border px-3 text-xs transition-colors ${value === c ? "border-brand bg-brand-soft text-brand" : "border-ink/30 hover:border-ink/60"}`}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

interface Change { label: string; text: string; up: boolean }

/** What goes up or down. A long note is cut short here; the lines themselves are right beside it. */
function ChangeList({ items }: { items: Change[] }) {
  const more = items.length > 8 ? items.length - 7 : 0;
  return (
    <>
      <dl className="space-y-2 text-sm">
        {(more ? items.slice(0, 7) : items).map((e, i) => (
          <div key={i} className="flex items-baseline justify-between gap-4">
            <dt className="min-w-0">{e.label}</dt>
            <dd className={`whitespace-nowrap font-medium tabular-nums ${e.up ? "text-ok" : ""}`}>{e.text}</dd>
          </div>
        ))}
      </dl>
      {more > 0 && <p className="mt-2 text-sm text-muted">dan {more} barang lain</p>}
    </>
  );
}

export function RecordScreen({ start = "PURCHASE" }: { start?: Kind }) {
  const toast = useToast();
  const products = useLiveQuery(() => db.products.orderBy("name").filter((p) => p.active).toArray(), []);
  const members = useLiveQuery(() => db.members.orderBy("memberNo").filter((m) => m.active).toArray(), []);
  const [kind, setKind] = useState<Kind>(start);
  const [rows, setRowsOf] = useState<Record<GoodsKind, GoodsRow[]>>(() => ({
    PURCHASE: loadDraft("PURCHASE"), OPENING_STOCK: loadDraft("OPENING_STOCK"), STOCK_COUNT: loadDraft("STOCK_COUNT"),
  }));
  const setRows = (k: GoodsKind, next: GoodsRow[]) => { keepDraft(k, next); setRowsOf((all) => ({ ...all, [k]: next })); };
  const [memberId, setMemberId] = useState("");
  const [savingType, setSavingType] = useState<SavingType>("WAJIB");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [savings, setSavings] = useState(NO_SAVINGS);

  const recent = useLiveQuery(
    () => db.transactions.orderBy("occurredAt").reverse().filter((t) => t.type === kind).limit(6).toArray(),
    [kind],
  );
  // Entered already (products, members, and "cash"), or waiting in the outbox. The server refuses a second one anyway; this saves the round trip.
  const counted = useLiveQuery(async () => {
    const ids = new Set<string>();
    await db.transactions.filter((t) => t.type.startsWith("OPENING_") && !t.reversedById).each((t) => {
      if (t.type === "OPENING_CASH") ids.add("cash");
      if (t.type === "OPENING_SAVING" && t.memberId) ids.add(t.memberId);
      t.stockLines?.forEach((l) => ids.add(l.productId));
    });
    await db.outbox.each(({ payload: p }) => {
      if (p.type === "OPENING_CASH") ids.add("cash");
      if (p.type === "OPENING_SAVING") ids.add(p.memberId);
      if (p.type === "OPENING_STOCK") p.lines.forEach((l) => ids.add(l.productId));
    });
    return ids;
  }, []);
  const localStock = useLocalStock(products);
  /** Counted earlier today, so a long shelf can be done in parts without starting over. */
  const countedToday = useLiveQuery(async () => {
    const today = dayKey(new Date());
    const ids = new Set<string>();
    await db.transactions.where("occurredAt").aboveOrEqual(new Date(Date.now() - 86_400_000).toISOString())
      .filter((t) => t.type === "STOCK_COUNT" && !t.reversedById && dayKey(t.occurredAt) === today)
      .each((t) => t.stockLines?.forEach((l) => ids.add(l.productId)));
    await db.outbox.each(({ payload: p }) => { if (p.type === "STOCK_COUNT" && dayKey(p.occurredAt) === today) p.lines.forEach((l) => ids.add(l.productId)); });
    return ids;
  }, []);
  const stockText = (t: SyncedTransactionDto) =>
    t.stockLines?.map((l) => { const p = products?.find((x) => x.id === l.productId); return `${p?.name ?? "Produk"} ${l.counted ?? l.qty} ${p?.unit ?? ""}`.trim(); }).join(", ");
  const goodsText = (t: SyncedTransactionDto) => t.lines?.map((l) => `${products?.find((p) => p.id === l.productId)?.name ?? "Produk"} × ${l.qty}`).join(", ");
  const opening = kind === "OPENING_STOCK";
  const counting = kind === "STOCK_COUNT";
  const memberName = (id: string | null) => members?.find((m) => m.id === id)?.name;

  const money = parseRupiah(amount);
  const goods = isGoods(kind) ? kind : null;
  const read = goods ? readRows(goods, rows[goods]) : { lines: [], skipped: 0, incomplete: 0 };
  const goodsReady = read.lines.length > 0 && read.incomplete === 0;
  const goodsTotal = read.lines.reduce((n, l) => n + l.qty * l.price, 0);
  const product = (id: string) => products?.find((p) => p.id === id);
  const amounts = { POKOK: parseRupiah(savings.POKOK), WAJIB: parseRupiah(savings.WAJIB), SUKARELA: parseRupiah(savings.SUKARELA) };
  const savingsTotal = amounts.POKOK + amounts.WAJIB + amounts.SUKARELA;
  const cashDone = kind === "OPENING_CASH" && !!counted?.has("cash");
  const VALID: Record<Kind, boolean> = {
    PURCHASE: goodsReady,
    STOCK_COUNT: goodsReady && reason.trim().length >= 3,
    EXPENSE: money > 0 && category.trim().length > 0,
    SAVING_DEPOSIT: money > 0 && !!memberId,
    SAVING_WITHDRAWAL: money > 0 && !!memberId,
    OPENING_CASH: money > 0 && !cashDone,
    OPENING_SAVING: savingsTotal > 0 && !!memberId && !counted?.has(memberId),
    OPENING_STOCK: goodsReady && !read.lines.some((l) => counted?.has(l.productId)),
  };
  const valid = VALID[kind];

  /** The transaction as it would be recorded. Also drives the ledger preview, from the same rules the server uses. */
  const draft = useMemo((): BaseTransactionInput | null => {
    if (!valid) return null;
    const base = { id: "00000000-0000-7000-8000-000000000000", occurredAt: new Date().toISOString(), ...(note.trim() ? { note: note.trim() } : {}) };
    if (kind === "PURCHASE") return { ...base, type: "PURCHASE", lines: read.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.price })) };
    if (kind === "STOCK_COUNT") return { ...base, type: "STOCK_COUNT", reason: reason.trim(), lines: read.lines.map((l) => ({ productId: l.productId, counted: l.qty })) };
    if (kind === "OPENING_STOCK") return { ...base, type: "OPENING_STOCK", lines: read.lines.map((l) => ({ productId: l.productId, qty: l.qty })) };
    if (kind === "OPENING_CASH") return { ...base, type: "OPENING_CASH", amount: money };
    if (kind === "OPENING_SAVING") return { ...base, type: "OPENING_SAVING", memberId, amounts };
    if (kind === "EXPENSE") return { ...base, type: "EXPENSE", category: category.trim(), amount: money };
    return { ...base, type: kind, memberId, savingType, amount: money };
    // amounts and read are rebuilt every render; savings and rows are what they come from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, kind, rows, money, category, memberId, savingType, note, savings, reason]);

  const journal = draft ? buildJournal(draft) : [];
  const stock = draft ? buildStockMovements(draft, localStock) : [];

  /** The same entry in everyday words. Read off the journal, so it can never disagree with what gets saved. */
  const effects = [
    ...journal.filter((l) => l.account === "KAS").map((l) => ({ label: "Kas", n: l.debit - l.credit })),
    ...(journal.some((l) => l.account === "SIMPANAN_ANGGOTA")
      ? [{ label: `Simpanan ${memberName(memberId) ?? "anggota"}`, n: journal.reduce((s, l) => s + (l.account === "SIMPANAN_ANGGOTA" ? l.credit - l.debit : 0), 0) }] : []),
  ].map((e) => ({ label: e.label, text: signedRp(e.n), up: e.n > 0 }))
    .concat(stock.map((m) => ({ label: `Stok ${product(m.productId)?.name ?? "barang"}`, text: `${signed(m.qtyDelta)} ${product(m.productId)?.unit ?? ""}`, up: m.qtyDelta > 0 })));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const { id: _placeholder, occurredAt: _now, ...body } = draft;
    await engine.record(body as Parameters<typeof engine.record>[0]);
    const only = read.lines.length === 1 ? read.lines[0]! : null;
    toast(goods
      ? `${label.label} ${only ? `${product(only.productId)?.name} ${only.qty} ${product(only.productId)?.unit}` : `${read.lines.length} barang`} tersimpan`
      : `${label.label} ${rp(transactionTotal(draft))} tersimpan`);
    if (goods) setRows(goods, [newRow()]);
    setReason("");
    if (kind === "OPENING_SAVING") { setMemberId(""); setSavings(NO_SAVINGS); }
    setAmount("");
    setNote("");
    void engine.sync().catch(() => undefined);
  }

  const label = KINDS.find((k) => k.value === kind)!;

  return (
    <div className="space-y-6">
      <div>
        <Tabs<Tab>
          label="Jenis catatan" value={kind.startsWith("OPENING_") ? "OPENING" : (kind as Tab)} options={TABS}
          onChange={(t) => setKind(t === "OPENING" ? "OPENING_CASH" : t)}
        />
        {kind.startsWith("OPENING_") && <div className="mt-5"><Segmented label="Data awal" value={kind} options={OPENINGS} onChange={setKind} /></div>}
        <p className="mt-5 max-w-2xl text-base">{label.hint}</p>
      </div>

      <div className="grid grid-cols-1 gap-10 xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start xl:gap-10 min-[1400px]:grid-cols-[minmax(0,1fr)_22rem] min-[1400px]:gap-16">
        <form onSubmit={submit}>
          <div className="space-y-6">
            {goods && (
              <GoodsRows
                key={goods} kind={goods} rows={rows[goods]} onChange={(next) => setRows(goods, next)} products={products ?? []} stock={localStock}
                taken={opening ? counted : undefined}
                listAll={opening ? products?.filter((p) => !counted?.has(p.id)) : counting ? products?.filter((p) => !countedToday?.has(p.id)) : undefined}
              />
            )}
            <div className="grid gap-5 sm:grid-cols-2">
              {counting && (
                <div className="sm:col-span-2">
                  <Field label="Alasan" hint="Berlaku untuk semua barang di daftar ini. Kalau alasannya beda, simpan terpisah.">
                    <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={100} placeholder="Tulis sendiri, atau pilih di bawah" />
                  </Field>
                  <Presets options={COUNT_REASONS} value={reason} onPick={setReason} />
                </div>
              )}
              {kind === "OPENING_SAVING" && (
                <>
                  <div className="sm:col-span-2">
                    <Field label="Anggota" hint={counted?.has(memberId) ? "Simpanan awal anggota ini sudah diisi. Kalau salah, batalkan dulu di Riwayat." : undefined}>
                      <Select value={memberId} onChange={(e) => setMemberId(e.target.value)} required>
                        <option value="">Pilih anggota</option>
                        {members?.map((m) => {
                          const done = !!counted?.has(m.id);
                          return <option key={m.id} value={m.id} disabled={done}>{m.name} ({done ? "sudah diisi" : m.memberNo})</option>;
                        })}
                      </Select>
                    </Field>
                  </div>
                  <div className="grid gap-4 sm:col-span-2 xl:grid-cols-3">
                    {SAVING_TYPES.map((s) => (
                      <Field key={s.value} label={`Simpanan ${s.label.toLowerCase()}`}>
                        <Input inputMode="numeric" value={savings[s.value] ? rp(amounts[s.value]) : ""} onChange={(e) => setSavings((v) => ({ ...v, [s.value]: e.target.value }))} placeholder="Rp0" className="font-medium" />
                      </Field>
                    ))}
                  </div>
                </>
              )}
              {(kind === "SAVING_DEPOSIT" || kind === "SAVING_WITHDRAWAL") && (
                <>
                  <Field label="Anggota">
                    <Select value={memberId} onChange={(e) => setMemberId(e.target.value)} required>
                      <option value="">Pilih anggota</option>
                      {members?.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.memberNo})</option>)}
                    </Select>
                  </Field>
                  <Field label="Jenis simpanan">
                    <Select value={savingType} onChange={(e) => setSavingType(e.target.value as SavingType)}>
                      <option value="POKOK">Pokok (sekali saat daftar)</option>
                      <option value="WAJIB">Wajib (rutin tiap bulan)</option>
                      <option value="SUKARELA">Sukarela</option>
                    </Select>
                  </Field>
                </>
              )}
              {kind === "EXPENSE" && (
                <div className="sm:col-span-2">
                  <Field label="Untuk apa">
                    <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Tulis sendiri, atau pilih di bawah" />
                  </Field>
                  <Presets options={EXPENSE_PRESETS} value={category} onPick={setCategory} />
                </div>
              )}
              {!goods && kind !== "OPENING_SAVING" && <Field
                label="Jumlah uang"
                hint={cashDone ? "Saldo awal kas sudah diisi. Kalau salah, batalkan dulu di Riwayat." : undefined}
              >
                <Input inputMode="numeric" disabled={cashDone} value={amount ? rp(money) : ""} onChange={(e) => setAmount(e.target.value)} placeholder="Rp0" className="font-medium" />
              </Field>}
              <Field label="Catatan" hint={counting || kind.startsWith("OPENING_") ? "Boleh kosong. Misalnya siapa yang menghitung." : "Boleh kosong. Misalnya nama pemasok atau nomor nota."}>
                <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <p className="text-sm text-muted">
                {read.incomplete > 0 ? `Ada ${read.incomplete} baris yang belum lengkap.`
                  : kind === "PURCHASE" && goodsReady ? <>Total dibayar <Money className="font-medium text-ink">{rp(goodsTotal)}</Money></>
                  : goods && goodsReady ? `${read.lines.length} barang diisi${read.skipped > 0 ? `, ${read.skipped} yang kosong dilewati` : ""}.${counting && !valid ? " Isi alasannya dulu." : ""}`
                  : valid ? "Periksa yang akan berubah, lalu simpan." : "Lengkapi isian dulu untuk menyimpan."}
              </p>
              <Button type="submit" disabled={!valid} className="w-full sm:w-auto sm:min-w-44">Simpan {label.label.toLowerCase()}</Button>
            </div>
          </div>
        </form>

        <div className="space-y-8">
          {/* What will be written, using the same journal rules the server applies. Teaches double entry without saying so. */}
          <Card quiet>
            <CardTitle>Yang akan berubah</CardTitle>
            {opening && valid ? (
              <>
                <ChangeList items={effects} />
                <p className="mt-3 text-sm text-muted">Kas tidak berubah, karena tidak ada uang yang berpindah.</p>
              </>
            ) : counting && goodsReady ? (
              <>
                <ChangeList items={read.lines.map((l) => {
                  const diff = l.qty - (localStock.get(l.productId) ?? 0);
                  return { label: product(l.productId)?.name ?? "Barang", text: diff === 0 ? "Cocok" : `${signed(diff)} ${product(l.productId)?.unit ?? ""}`, up: diff > 0 };
                })} />
                <p className="mt-3 text-sm text-muted">Kas tidak berubah. Selisih pastinya dihitung saat catatan ini terkirim.</p>
              </>
            ) : counting ? (
              <p className="text-sm text-muted">Setelah barang dan jumlahnya diisi, di sini muncul selisihnya dengan stok yang tercatat.</p>
            ) : journal.length === 0 ? (
              <p className="text-sm text-muted">Isi dulu formulirnya. Di sini nanti terlihat kas, simpanan, dan stok yang bertambah atau berkurang.</p>
            ) : (
              <>
                <ChangeList items={effects} />
                <details className="mt-4 border-t border-line pt-3">
                  <summary className="cursor-pointer text-xs text-muted hover:text-ink">Lihat jurnal (debit dan kredit)</summary>
                    <table className="mt-3 w-full text-xs">
                      <thead>
                        <tr className="border-b border-line text-xs text-muted">
                          <th className="pb-1.5 text-left font-medium">Akun</th>
                          <th className="pb-1.5 text-right font-medium">Debit</th>
                          <th className="pb-1.5 text-right font-medium">Kredit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {journal.map((l, i) => (
                          <tr key={i}>
                            <td className={`py-1.5 pr-2 ${l.credit ? "pl-3" : ""}`}>
                              {ACCOUNTS[l.account].name}
                              {" "}<span className="text-xs text-muted">{ACCOUNTS[l.account].code}</span>
                            </td>
                            <td className="py-1.5 text-right align-top tabular-nums">{l.debit ? rp(l.debit) : ""}</td>
                            <td className="py-1.5 pl-2 text-right align-top tabular-nums">{l.credit ? rp(l.credit) : ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-2">
                      <TotalLine label="Seimbang" size="md">{rp(journal.reduce((s, l) => s + l.debit, 0))}</TotalLine>
                    </div>
                </details>
              </>
            )}
          </Card>

          <section className="px-5">
            <CardTitle>Terakhir dicatat</CardTitle>
            {!recent?.length ? (
              <p className="text-sm text-muted">Belum ada {label.label.toLowerCase()} yang tercatat.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {recent.map((t) => (
                  <li key={t.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className={`block truncate ${t.reversedById ? "text-muted line-through" : ""}`}>{stockText(t) ?? goodsText(t) ?? t.category ?? memberName(t.memberId) ?? `Oleh ${t.createdBy}`}</span>
                      <span className="text-xs text-muted">{when(t.occurredAt)}</span>
                    </span>
                    {!t.stockLines && <Money className="font-semibold">{rp(t.total)}</Money>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
