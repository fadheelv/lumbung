import { useMemo, useState, type FormEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ACCOUNTS, buildJournal, buildStockMovements, type BaseTransactionInput, type SavingType, type SyncedTransactionDto } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { parseRupiah, rp, when } from "../lib/format";
import { Button, Card, CardTitle, Field, Input, Money, Segmented, Select, TotalLine } from "../components/ui";
import { useToast } from "../components/Toast";

type Kind = "PURCHASE" | "SAVING_DEPOSIT" | "SAVING_WITHDRAWAL" | "EXPENSE" | "OPENING_STOCK";
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "PURCHASE", label: "Pembelian", hint: "Barang masuk dari pemasok." },
  { value: "SAVING_DEPOSIT", label: "Setor simpanan", hint: "Anggota menyetor uang ke koperasi." },
  { value: "SAVING_WITHDRAWAL", label: "Tarik simpanan", hint: "Anggota mengambil sebagian simpanannya." },
  { value: "EXPENSE", label: "Pengeluaran", hint: "Biaya operasional toko." },
  { value: "OPENING_STOCK", label: "Stok awal", hint: "Barang yang sudah ada sebelum pakai Lumbung. Sekali per produk, kas tidak berubah." },
];
const EXPENSE_PRESETS = ["Listrik", "Transport", "Alat tulis", "Kebersihan", "Air"];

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
  const [note, setNote] = useState("");

  const recent = useLiveQuery(
    () => db.transactions.orderBy("serverSeq").reverse().filter((t) => t.type === kind).limit(6).toArray(),
    [kind],
  );
  // Counted already, or waiting in the outbox. The server refuses a second one anyway; this saves the round trip.
  const counted = useLiveQuery(async () => {
    const ids = new Set<string>();
    await db.transactions.filter((t) => t.type === "OPENING_STOCK" && !t.reversedById).each((t) => t.stockLines?.forEach((l) => ids.add(l.productId)));
    await db.outbox.each((o) => { if (o.payload.type === "OPENING_STOCK") o.payload.lines.forEach((l) => ids.add(l.productId)); });
    return ids;
  }, []);
  const stockText = (t: SyncedTransactionDto) =>
    t.stockLines?.map((l) => { const p = products?.find((x) => x.id === l.productId); return `${p?.name ?? "Produk"} ${l.qty} ${p?.unit ?? ""}`.trim(); }).join(", ");
  const opening = kind === "OPENING_STOCK";
  const memberName = (id: string | null) => members?.find((m) => m.id === id)?.name;

  const money = parseRupiah(amount);
  const quantity = Math.max(0, Math.floor(Number(qty) || 0));
  const product = products?.find((p) => p.id === productId);
  const valid = opening ? !!productId && quantity > 0 && !counted?.has(productId) : money > 0 &&
    (kind === "PURCHASE" ? !!productId && quantity > 0 : kind === "EXPENSE" ? category.trim().length > 0 : !!memberId);

  /** The transaction as it would be recorded. Also drives the ledger preview, from the same rules the server uses. */
  const draft = useMemo((): BaseTransactionInput | null => {
    if (!valid) return null;
    const base = { id: "00000000-0000-7000-8000-000000000000", occurredAt: new Date().toISOString(), ...(note.trim() ? { note: note.trim() } : {}) };
    if (kind === "PURCHASE") return { ...base, type: "PURCHASE", lines: [{ productId, qty: quantity, unitCost: money }] };
    if (kind === "OPENING_STOCK") return { ...base, type: "OPENING_STOCK", lines: [{ productId, qty: quantity }] };
    if (kind === "EXPENSE") return { ...base, type: "EXPENSE", category: category.trim(), amount: money };
    return { ...base, type: kind, memberId, savingType, amount: money };
  }, [valid, kind, productId, quantity, money, category, memberId, savingType, note]);

  const journal = draft ? buildJournal(draft) : [];
  const stock = draft ? buildStockMovements(draft) : [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const { id: _placeholder, occurredAt: _now, ...body } = draft;
    await engine.record(body as Parameters<typeof engine.record>[0]);
    toast(opening ? `Stok awal ${product?.name} ${quantity} ${product?.unit} tersimpan` : `${KINDS.find((k) => k.value === kind)!.label} ${rp(kind === "PURCHASE" ? money * quantity : money)} tersimpan`);
    if (opening) setProductId("");
    setAmount("");
    setNote("");
    setQty("1");
    void engine.sync().catch(() => undefined);
  }

  const label = KINDS.find((k) => k.value === kind)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented label="Jenis catatan" value={kind} options={KINDS} onChange={(k) => setKind(k)} />
        <p className="text-sm text-muted">{label.hint}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <form onSubmit={submit}>
          <Card className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {(kind === "PURCHASE" || opening) && (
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
                  <Field label={`Jumlah${product ? ` (${product.unit})` : ""}`} hint={product && typeof product.stock === "number" ? `Stok sekarang ${product.stock} ${product.unit}` : undefined}>
                    <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} />
                  </Field>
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
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {EXPENSE_PRESETS.map((c) => (
                      <button
                        type="button" key={c} onClick={() => setCategory(c)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${category === c ? "border-brand bg-brand-soft text-brand" : "border-line hover:border-ink/30"}`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!opening && <Field
                label={kind === "PURCHASE" ? "Harga beli per satuan" : "Jumlah uang"}
                hint={kind === "PURCHASE" && product ? `Harga jual sekarang ${rp(product.salePrice)} / ${product.unit}` : undefined}
              >
                <Input inputMode="numeric" value={amount ? rp(money) : ""} onChange={(e) => setAmount(e.target.value)} placeholder="Rp0" className="font-semibold" />
              </Field>}
              <Field label="Catatan" hint={opening ? "Boleh kosong. Misalnya siapa yang menghitung." : "Boleh kosong. Misalnya nama pemasok atau nomor nota."}>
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
                        <td className={`whitespace-nowrap py-1.5 ${l.credit ? "pl-4" : ""}`}>
                          {ACCOUNTS[l.account].name}
                          <span className="ml-1.5 text-xs text-muted">{ACCOUNTS[l.account].code}</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{l.debit ? rp(l.debit) : ""}</td>
                        <td className="py-1.5 text-right tabular-nums">{l.credit ? rp(l.credit) : ""}</td>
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
