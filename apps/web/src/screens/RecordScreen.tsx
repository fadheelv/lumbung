import { useMemo, useState, type FormEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ACCOUNTS, buildJournal, buildStockMovements, type BaseTransactionInput, type SavingType, type SyncedTransactionDto, transactionTotal } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { parseRupiah, rp, signed, when } from "../lib/format";
import { useLocalStock } from "../lib/use-local-stock";
import { Button, Card, CardTitle, Field, Input, Money, Segmented, Select, TotalLine } from "../components/ui";
import { useToast } from "../components/Toast";

type Kind = "PURCHASE" | "STOCK_COUNT" | "SAVING_DEPOSIT" | "SAVING_WITHDRAWAL" | "EXPENSE" | "OPENING_CASH" | "OPENING_SAVING" | "OPENING_STOCK";
type Tab = Exclude<Kind, `OPENING_${string}`> | "OPENING";
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "PURCHASE", label: "Pembelian", hint: "Barang masuk dari pemasok." },
  { value: "SAVING_DEPOSIT", label: "Setor simpanan", hint: "Anggota menyetor uang ke koperasi." },
  { value: "SAVING_WITHDRAWAL", label: "Tarik simpanan", hint: "Anggota mengambil sebagian simpanannya." },
  { value: "EXPENSE", label: "Pengeluaran", hint: "Biaya operasional toko." },
  { value: "STOCK_COUNT", label: "Stok opname", hint: "Samakan stok di buku dengan barang di rak. Pastikan semua perangkat sudah terkirim sebelum menghitung." },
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
          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${value === c ? "border-brand bg-brand-soft text-brand" : "border-line hover:border-ink/30"}`}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

export function RecordScreen() {
  const toast = useToast();
  const products = useLiveQuery(() => db.products.orderBy("name").filter((p) => p.active).toArray(), []);
  const members = useLiveQuery(() => db.members.orderBy("memberNo").filter((m) => m.active).toArray(), []);
  const [kind, setKind] = useState<Kind>("PURCHASE");
  const [productId, setProductId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [savingType, setSavingType] = useState<SavingType>("WAJIB");
  const [qty, setQty] = useState("1");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [savings, setSavings] = useState(NO_SAVINGS);

  const recent = useLiveQuery(
    () => db.transactions.orderBy("serverSeq").reverse().filter((t) => t.type === kind).limit(6).toArray(),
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
  /** An empty box for a count: a default figure would be saved by accident. */
  const pickKind = (k: Kind) => { setKind(k); setQty(k === "STOCK_COUNT" ? "" : "1"); };
  const stockText = (t: SyncedTransactionDto) =>
    t.stockLines?.map((l) => { const p = products?.find((x) => x.id === l.productId); return `${p?.name ?? "Produk"} ${l.counted ?? l.qty} ${p?.unit ?? ""}`.trim(); }).join(", ");
  const opening = kind === "OPENING_STOCK";
  const counting = kind === "STOCK_COUNT";
  const memberName = (id: string | null) => members?.find((m) => m.id === id)?.name;

  const money = parseRupiah(amount);
  const quantity = Math.max(0, Math.floor(Number(qty) || 0));
  const product = products?.find((p) => p.id === productId);
  const amounts = { POKOK: parseRupiah(savings.POKOK), WAJIB: parseRupiah(savings.WAJIB), SUKARELA: parseRupiah(savings.SUKARELA) };
  const savingsTotal = amounts.POKOK + amounts.WAJIB + amounts.SUKARELA;
  const cashDone = kind === "OPENING_CASH" && !!counted?.has("cash");
  const bookStock = localStock.get(productId);
  const VALID: Record<Kind, boolean> = {
    PURCHASE: money > 0 && !!productId && quantity > 0,
    STOCK_COUNT: !!productId && qty !== "" && reason.trim().length >= 3,
    EXPENSE: money > 0 && category.trim().length > 0,
    SAVING_DEPOSIT: money > 0 && !!memberId,
    SAVING_WITHDRAWAL: money > 0 && !!memberId,
    OPENING_CASH: money > 0 && !cashDone,
    OPENING_SAVING: savingsTotal > 0 && !!memberId && !counted?.has(memberId),
    OPENING_STOCK: !!productId && quantity > 0 && !counted?.has(productId),
  };
  const valid = VALID[kind];

  /** The transaction as it would be recorded. Also drives the ledger preview, from the same rules the server uses. */
  const draft = useMemo((): BaseTransactionInput | null => {
    if (!valid) return null;
    const base = { id: "00000000-0000-7000-8000-000000000000", occurredAt: new Date().toISOString(), ...(note.trim() ? { note: note.trim() } : {}) };
    if (kind === "PURCHASE") return { ...base, type: "PURCHASE", lines: [{ productId, qty: quantity, unitCost: money }] };
    if (kind === "STOCK_COUNT") return { ...base, type: "STOCK_COUNT", reason: reason.trim(), lines: [{ productId, counted: quantity }] };
    if (kind === "OPENING_STOCK") return { ...base, type: "OPENING_STOCK", lines: [{ productId, qty: quantity }] };
    if (kind === "OPENING_CASH") return { ...base, type: "OPENING_CASH", amount: money };
    if (kind === "OPENING_SAVING") return { ...base, type: "OPENING_SAVING", memberId, amounts };
    if (kind === "EXPENSE") return { ...base, type: "EXPENSE", category: category.trim(), amount: money };
    return { ...base, type: kind, memberId, savingType, amount: money };
    // amounts is rebuilt every render; savings is what it comes from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, kind, productId, quantity, money, category, memberId, savingType, note, savings, reason]);

  const journal = draft ? buildJournal(draft) : [];
  const stock = draft ? buildStockMovements(draft, localStock) : [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const { id: _placeholder, occurredAt: _now, ...body } = draft;
    await engine.record(body as Parameters<typeof engine.record>[0]);
    toast(opening || counting ? `${label.label} ${product?.name} ${quantity} ${product?.unit} tersimpan` : `${KINDS.find((k) => k.value === kind)!.label} ${rp(transactionTotal(draft))} tersimpan`);
    if (opening || counting) setProductId("");
    setReason("");
    if (kind === "OPENING_SAVING") { setMemberId(""); setSavings(NO_SAVINGS); }
    setAmount("");
    setNote("");
    setQty(counting ? "" : "1");
    void engine.sync().catch(() => undefined);
  }

  const label = KINDS.find((k) => k.value === kind)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented<Tab>
          label="Jenis catatan" value={kind.startsWith("OPENING_") ? "OPENING" : (kind as Tab)} options={TABS}
          onChange={(t) => pickKind(t === "OPENING" ? "OPENING_CASH" : t)}
        />
        {kind.startsWith("OPENING_") && <Segmented label="Data awal" value={kind} options={OPENINGS} onChange={pickKind} />}
        <p className="text-sm text-muted">{label.hint}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <form onSubmit={submit}>
          <Card className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {(kind === "PURCHASE" || opening || counting) && (
                <>
                  <Field label="Produk" hint={opening && counted?.has(productId) ? "Stok awal produk ini sudah diisi. Kalau salah, batalkan dulu di Riwayat." : undefined}>
                    <Select value={productId} onChange={(e) => setProductId(e.target.value)} required>
                      <option value="">Pilih produk</option>
                      {products?.map((p) => {
                        const done = opening && !!counted?.has(p.id);
                        return <option key={p.id} value={p.id} disabled={done}>{p.name} ({done ? "sudah diisi" : p.unit})</option>;
                      })}
                    </Select>
                  </Field>
                  <Field label={`${counting ? "Jumlah di rak" : "Jumlah"}${product ? ` (${product.unit})` : ""}`} hint={product && bookStock !== undefined ? `Stok di buku ${bookStock} ${product.unit}` : undefined}>
                    <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} />
                  </Field>
                </>
              )}
              {counting && (
                <div className="sm:col-span-2">
                  <Field label="Alasan">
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
                  <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
                    {SAVING_TYPES.map((s) => (
                      <Field key={s.value} label={`Simpanan ${s.label.toLowerCase()}`}>
                        <Input inputMode="numeric" value={savings[s.value] ? rp(amounts[s.value]) : ""} onChange={(e) => setSavings((v) => ({ ...v, [s.value]: e.target.value }))} placeholder="Rp0" className="font-semibold" />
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
              {!opening && !counting && kind !== "OPENING_SAVING" && <Field
                label={kind === "PURCHASE" ? "Harga beli per satuan" : "Jumlah uang"}
                hint={cashDone ? "Saldo awal kas sudah diisi. Kalau salah, batalkan dulu di Riwayat."
                  : kind === "PURCHASE" && product ? `Harga jual sekarang ${rp(product.salePrice)} / ${product.unit}` : undefined}
              >
                <Input inputMode="numeric" disabled={cashDone} value={amount ? rp(money) : ""} onChange={(e) => setAmount(e.target.value)} placeholder="Rp0" className="font-semibold" />
              </Field>}
              <Field label="Catatan" hint={counting || kind.startsWith("OPENING_") ? "Boleh kosong. Misalnya siapa yang menghitung." : "Boleh kosong. Misalnya nama pemasok atau nomor nota."}>
                <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="text-sm text-muted">
                {kind === "PURCHASE" && money > 0 && quantity > 0
                  ? <>Total dibayar <Money className="font-bold text-ink">{rp(money * quantity)}</Money></>
                  : valid ? "Periksa dampaknya ke buku, lalu simpan." : "Lengkapi isian untuk melihat dampaknya ke buku."}
              </p>
              <Button type="submit" disabled={!valid} className="w-full sm:w-auto sm:min-w-44">Simpan {label.label.toLowerCase()}</Button>
            </div>
          </Card>
        </form>

        <div className="space-y-6">
          {/* What will be written, using the same journal rules the server applies. Teaches double entry without saying so. */}
          <Card>
            <CardTitle aside="Pratinjau">Dampak ke buku</CardTitle>
            {opening && valid && product ? (
              <p className="text-sm text-muted">
                Stok {product.name} <span className="font-semibold text-ok">+{quantity} {product.unit}</span>. Kas dan akun lain tidak berubah, karena tidak ada uang yang berpindah.
              </p>
            ) : counting && product && qty !== "" && bookStock !== undefined ? (
              <>
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between gap-4"><dt>Stok di buku</dt><dd className="tabular-nums">{bookStock} {product.unit}</dd></div>
                  <div className="flex justify-between gap-4"><dt>Jumlah di rak</dt><dd className="tabular-nums">{quantity} {product.unit}</dd></div>
                </dl>
                <div className="mt-2">
                  <TotalLine label="Selisih" size="md">{signed(quantity - bookStock)} {product.unit}</TotalLine>
                </div>
                <p className="mt-3 text-sm text-muted">Kas tidak berubah. Selisih pastinya dihitung server saat catatan ini terkirim.</p>
              </>
            ) : counting ? (
              <p className="text-sm text-muted">Setelah produk dan jumlahnya diisi, di sini muncul selisihnya dengan buku.</p>
            ) : journal.length === 0 ? (
              <p className="text-sm text-muted">Setelah isian lengkap, di sini muncul akun mana yang bertambah dan berkurang.</p>
            ) : (
              <>
                <table className="w-full text-sm">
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
                {stock.length > 0 && product && (
                  <p className="mt-3 text-sm text-muted">
                    Stok {product.name} <span className="font-semibold text-ok">+{stock[0]!.qtyDelta} {product.unit}</span>
                  </p>
                )}
              </>
            )}
          </Card>

          <Card>
            <CardTitle>Terakhir dicatat</CardTitle>
            {!recent?.length ? (
              <p className="text-sm text-muted">Belum ada {label.label.toLowerCase()} yang tercatat.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {recent.map((t) => (
                  <li key={t.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className={`block truncate ${t.reversedById ? "text-muted line-through" : ""}`}>{stockText(t) ?? memberName(t.memberId) ?? t.createdBy}</span>
                      <span className="text-xs text-muted">{when(t.occurredAt)}</span>
                    </span>
                    {!t.stockLines && <Money className="font-semibold">{rp(t.total)}</Money>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
