import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { Printer, Share2 } from "lucide-react";
import { db, type Session } from "../lib/db";
import { rp } from "../lib/format";
import { receiptCode, receiptText, receiptTime, type Receipt } from "../lib/receipt";
import { Button } from "./ui";
import { useToast } from "./Toast";

/** Print or send the receipt of one sale. Both work without a connection. */
export function ReceiptActions({ receipt, className = "" }: { receipt: Receipt; className?: string }) {
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  const cooperative = useLiveQuery(async () => (await db.getMeta<Session>("session"))?.cooperative.name, []) ?? "";

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  async function send() {
    const text = receiptText(receipt, cooperative);
    try {
      if (navigator.share) return await navigator.share({ text });
      await navigator.clipboard.writeText(text);
      toast("Struk disalin. Tempel di WhatsApp atau SMS.");
    } catch (e) {
      // Closing the share sheet is a choice, not a failure.
      if ((e as Error).name !== "AbortError") toast("Struk tidak bisa dikirim dari perangkat ini. Coba cetak.", "alert");
    }
  }

  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      <Button variant="secondary" onClick={() => setPrinting(true)}><Printer size={17} aria-hidden />Cetak struk</Button>
      <Button variant="secondary" onClick={() => void send()}><Share2 size={17} aria-hidden />Kirim struk</Button>
      {printing && createPortal(<Slip receipt={receipt} cooperative={cooperative} />, document.body)}
    </div>
  );
}

/** Black on white and as wide as the paper, up to an 80 mm roll. Hidden on screen; see the print rules in index.css. */
function Slip({ receipt: r, cooperative }: { receipt: Receipt; cooperative: string }) {
  const row = (label: string, value: string, strong = false) => (
    <p className={`flex justify-between gap-2 ${strong ? "font-bold" : ""}`}><span>{label}</span><span>{value}</span></p>
  );
  return (
    <div className="print-slip">
      <p className="text-center font-bold">{cooperative}</p>
      <p className="text-center">Struk {receiptCode(r.id)}{r.copy ? " (salinan)" : ""}</p>
      <p className="text-center">{receiptTime(r.at)}</p>
      <div className="my-2 border-y border-dashed border-black py-2">
        {r.lines.map((l, i) => (
          <div key={i} className="mb-1 break-inside-avoid last:mb-0">
            <p>{l.name}</p>
            {row(`${l.qty} ${l.unit} x ${rp(l.price)}`, rp(l.qty * l.price))}
          </div>
        ))}
      </div>
      {row("Total", rp(r.total), true)}
      {r.paid !== undefined && <>{row("Uang diterima", rp(r.paid))}{row("Kembalian", rp(r.paid - r.total))}</>}
      <p className="mt-3 text-center">Dilayani {r.cashier}</p>
      <p className="text-center">Terima kasih</p>
    </div>
  );
}
