import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus, Search } from "lucide-react";
import type { MemberDto, ProductDto } from "@lumbung/shared";
import { db } from "../lib/db";
import { authedGet, catalog } from "../lib/api";
import { parseRupiah, rp } from "../lib/format";
import { useOnline } from "../lib/useOnline";
import { ActiveToggle, Badge, Button, Empty, Field, Input, Money, Tabs } from "../components/ui";
import { FormDialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { AccountList } from "./AccountList";

type Kind = "products" | "members" | "accounts";
type Editing = { kind: "products"; row: ProductDto | null } | { kind: "members"; row: MemberDto | null };

const MAX_PRICE = 1_000_000_000;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const activeFirst = <T extends { active: boolean }>(rows: T[]) => [...rows].sort((a, b) => Number(b.active) - Number(a.active));

const PRODUCT_COLS = "lg:grid-cols-[minmax(0,1fr)_9rem_10rem_10rem_5rem]";
const MEMBER_COLS = "lg:grid-cols-[7rem_minmax(0,1fr)_10rem_5rem]";

/** The lists every other screen picks from. Editing needs a connection; reading does not. */
export function CatalogScreen({ add: adding }: { add?: "products" | "members" }) {
  const online = useOnline();
  const [kind, setKind] = useState<Kind>(adding ?? "products");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing | null>(adding ? { kind: adding, row: null } : null);
  const [addingAccount, setAddingAccount] = useState(false);
  const accountAdded = useCallback(() => setAddingAccount(false), []);
  const products = useLiveQuery(() => db.products.orderBy("name").toArray(), []);
  const members = useLiveQuery(() => db.members.orderBy("memberNo").toArray(), []);
  const balances = useBalances(kind === "members" && online, members);
  if (!products || !members) return null;

  const q = query.trim().toLowerCase();
  const shownProducts = activeFirst(products.filter((p) => p.name.toLowerCase().includes(q)));
  const shownMembers = activeFirst(members.filter((m) => `${m.memberNo} ${m.name}`.toLowerCase().includes(q)));
  const isProducts = kind === "products";
  const total = isProducts ? products.length : members.length;
  const shown = isProducts ? shownProducts.length : shownMembers.length;
  const noun = isProducts ? "produk" : kind === "members" ? "anggota" : "akun";
  const add = () => (kind === "accounts" ? setAddingAccount(true) : setEditing({ kind, row: null }));
  const editClass = "min-h-9 rounded-md px-2 text-sm font-medium text-brand hover:bg-brand-soft disabled:text-muted/60 disabled:hover:bg-transparent";

  return (
    <div className="space-y-4">
      {!online && kind !== "accounts" && (
        <p className="rounded-lg bg-grain-soft px-3 py-2 text-sm text-grain-ink">
          Sedang offline. Daftar tetap bisa dilihat, tapi menambah dan mengubah data butuh sinyal.
        </p>
      )}
      <Tabs
        label="Jenis data" value={kind} onChange={(k) => { setKind(k); setQuery(""); }}
        options={[{ value: "products", label: "Produk", count: products.length }, { value: "members", label: "Anggota", count: members.length }, { value: "accounts", label: "Akun" }]}
      />
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={`Cari ${noun}`} placeholder={isProducts ? "Cari nama produk" : kind === "members" ? "Cari nama atau nomor" : "Cari akun"}
            className="min-h-11 w-full rounded-lg border border-ink/30 bg-white pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted focus:border-brand focus:bg-white focus:ring-3 focus:ring-brand/15"
          />
        </div>
        <Button onClick={add} disabled={!online} aria-label={`Tambah ${noun}`} className="shrink-0"><Plus size={16} aria-hidden />Tambah<span className="-ml-1 hidden sm:inline">{noun}</span></Button>
      </div>

      {kind === "accounts" ? <AccountList query={query} online={online} adding={addingAccount} onAdded={accountAdded} /> : total === 0 ? (
        <Empty>
          {isProducts
            ? "Belum ada produk. Tambahkan barang yang dijual, lalu isi stok awalnya di Catat."
            : "Belum ada anggota. Tambahkan anggota supaya simpanannya bisa dicatat."}
        </Empty>
      ) : shown === 0 ? (
        <Empty>Tidak ada {noun} yang cocok dengan "{query.trim()}".</Empty>
      ) : (
        <div className="border-b border-line">
          {isProducts ? (
            <>
              <div className={`hidden gap-4 border-b border-t-2 border-b-line border-t-ink py-2.5 text-xs text-muted lg:grid ${PRODUCT_COLS}`}>
                <span>Produk</span><span className="text-right">Harga jual</span><span className="text-right">Stok</span><span className="text-right">Batas hampir habis</span><span />
              </div>
              <ul className="divide-y divide-line">
                {shownProducts.map((p) => {
                  const low = p.active && p.stock !== undefined && p.stock <= (p.lowStockAt ?? 5);
                  return (
                    <li key={p.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3.5 text-sm hover:bg-paper ${PRODUCT_COLS}`}>
                      <span className={`font-medium break-words ${p.active ? "" : "text-muted"}`}>{p.name} {!p.active && <Badge tone="plain">Nonaktif</Badge>}</span>
                      <Money className="text-right font-medium">{rp(p.salePrice)}<span className="font-normal text-muted lg:hidden"> / {p.unit}</span></Money>
                      <span className={`tabular-nums lg:text-right ${low ? "font-medium text-grain-ink" : ""}`}>
                        <span className="text-muted lg:hidden">Stok </span>{p.stock ?? "?"} {p.unit}
                      </span>
                      <span className="hidden text-right text-muted tabular-nums lg:block">{p.lowStockAt ?? "?"}</span>
                      <span className="text-right"><button className={editClass} disabled={!online} aria-label={`Ubah ${p.name}`} onClick={() => setEditing({ kind: "products", row: p })}>Ubah</button></span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <>
              <div className={`hidden gap-4 border-b border-t-2 border-b-line border-t-ink py-2.5 text-xs text-muted lg:grid ${MEMBER_COLS}`}>
                <span>Nomor</span><span>Nama</span><span className="text-right">Saldo simpanan</span><span />
              </div>
              <ul className="divide-y divide-line">
                {shownMembers.map((m) => {
                  const balance = balances?.get(m.id);
                  return (
                    <li key={m.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3.5 text-sm hover:bg-paper ${MEMBER_COLS}`}>
                      <span className="order-3 text-muted tabular-nums lg:order-none">{m.memberNo}</span>
                      <span className={`order-1 font-medium break-words lg:order-none ${m.active ? "" : "text-muted"}`}>{m.name} {!m.active && <Badge tone="plain">Nonaktif</Badge>}</span>
                      <Money className={`order-2 text-right font-medium lg:order-none ${balance !== undefined && balance < 0 ? "text-alert" : ""}`}>{balance === undefined ? "" : rp(balance)}</Money>
                      <span className="order-4 text-right lg:order-none"><button className={editClass} disabled={!online} aria-label={`Ubah ${m.name}`} onClick={() => setEditing({ kind: "members", row: m })}>Ubah</button></span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      {editing?.kind === "products" && <ProductForm row={editing.row} all={products} onClose={() => setEditing(null)} />}
      {editing?.kind === "members" && <MemberForm row={editing.row} all={members} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** Savings balances live on the server only. Missing ones stay blank rather than showing a wrong zero. */
function useBalances(enabled: boolean, members: MemberDto[] | undefined): Map<string, number> | null {
  const [balances, setBalances] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authedGet("/members");
        if (!res.ok) return;
        const rows = (await res.json()) as { id: string; savingsBalance: number }[];
        if (!cancelled) setBalances(new Map(rows.map((r) => [r.id, Number(r.savingsBalance)])));
      } catch { /* offline between checks: keep what we have */ }
    })();
    return () => { cancelled = true; };
  }, [enabled, members]);
  return balances;
}

function ProductForm({ row, all, onClose }: { row: ProductDto | null; all: ProductDto[]; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(row?.name ?? "");
  const [unit, setUnit] = useState(row?.unit ?? "");
  const [price, setPrice] = useState(row ? String(row.salePrice) : "");
  const [low, setLow] = useState(String(row?.lowStockAt ?? 5));
  const [active, setActive] = useState(row?.active ?? true);
  const salePrice = parseRupiah(price);
  const duplicate = all.some((p) => p.id !== row?.id && same(p.name, name));
  const valid = !!name.trim() && !!unit.trim() && salePrice > 0 && salePrice <= MAX_PRICE && low !== "" && Number(low) <= 100_000 && !duplicate;

  return (
    <FormDialog
      title={row ? "Ubah produk" : "Tambah produk"}
      body={row ? "Harga baru berlaku untuk penjualan berikutnya. Catatan lama tidak berubah." : "Stok mulai dari nol. Isi lewat Catat: Data awal kalau barangnya sudah ada, Pembelian kalau baru dibeli."}
      submitLabel={row ? "Simpan perubahan" : "Tambah produk"} valid={valid} onCancel={onClose}
      onSubmit={async () => {
        await catalog.saveProduct(row?.id ?? null, { name: name.trim(), unit: unit.trim(), salePrice, lowStockAt: Number(low), ...(row ? { active } : {}) });
        toast(row ? `${name.trim()} diperbarui` : `${name.trim()} ditambahkan`);
        onClose();
      }}
    >
      <Field label="Nama produk" hint={duplicate ? "Nama ini sudah ada di daftar, termasuk yang nonaktif." : undefined}>
        <Input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Beras 5 kg" />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Harga jual (Rp)" hint={salePrice > MAX_PRICE ? "Terlalu besar" : undefined}>
          <Input required inputMode="numeric" value={price && salePrice.toLocaleString("id-ID")} onChange={(e) => setPrice(e.target.value)} placeholder="0" className="text-right tabular-nums" />
        </Field>
        <Field label="Satuan">
          <Input required maxLength={20} list="units" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="kg, botol, karung" />
        </Field>
      </div>
      <datalist id="units">{[...new Set(all.map((p) => p.unit))].map((u) => <option key={u} value={u} />)}</datalist>
      <Field label="Batas hampir habis" hint="Kalau sisa stok sampai angka ini, produknya muncul di Ringkasan.">
        <Input required inputMode="numeric" value={low} onChange={(e) => setLow(e.target.value.replace(/\D/g, ""))} className="tabular-nums" />
      </Field>
      {row && <ActiveToggle active={active} onChange={setActive} hint="Produk nonaktif hilang dari Kasir dan Catat. Riwayatnya tetap ada." />}
    </FormDialog>
  );
}

function MemberForm({ row, all, onClose }: { row: MemberDto | null; all: MemberDto[]; onClose: () => void }) {
  const toast = useToast();
  const [memberNo, setMemberNo] = useState(row?.memberNo ?? "");
  const [name, setName] = useState(row?.name ?? "");
  const [active, setActive] = useState(row?.active ?? true);
  const duplicate = all.some((m) => m.id !== row?.id && same(m.memberNo, memberNo));
  const last = all.at(-1)?.memberNo;

  return (
    <FormDialog
      title={row ? "Ubah anggota" : "Tambah anggota"}
      body={row ? undefined : "Cukup nomor dan nama. Jangan masukkan NIK atau data pribadi lain."}
      submitLabel={row ? "Simpan perubahan" : "Tambah anggota"}
      valid={!!memberNo.trim() && !!name.trim() && !duplicate} onCancel={onClose}
      onSubmit={async () => {
        await catalog.saveMember(row?.id ?? null, { memberNo: memberNo.trim(), name: name.trim(), ...(row ? { active } : {}) });
        toast(row ? `${name.trim()} diperbarui` : `${name.trim()} ditambahkan`);
        onClose();
      }}
    >
      <Field label="Nomor anggota" hint={duplicate ? "Nomor ini sudah dipakai." : !row && last ? `Nomor terakhir: ${last}` : undefined}>
        <Input autoFocus required maxLength={20} value={memberNo} onChange={(e) => setMemberNo(e.target.value)} />
      </Field>
      <Field label="Nama">
        <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {row && <ActiveToggle active={active} onChange={setActive} hint="Anggota nonaktif tidak bisa dipilih di Catat. Saldo simpanannya harus nol dulu." />}
    </FormDialog>
  );
}
