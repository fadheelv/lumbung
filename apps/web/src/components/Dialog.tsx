import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "./ui";

/**
 * A modal that asks for a written reason before an action that cannot be undone (reverse, discard).
 * Built on <dialog>, so focus trapping, Esc, and the backdrop come from the browser.
 */
export function ReasonDialog({ open, title, body, confirmLabel, danger = true, onCancel, onConfirm }: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { setReason(""); setError(null); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);

  const valid = reason.trim().length >= 5;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      onCancel={(e) => { e.preventDefault(); onCancel(); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-white p-0 text-ink shadow-[var(--shadow-float)]"
    >
      <form onSubmit={submit} className="p-5">
        <h2 className="text-lg font-bold tracking-tight">{title}</h2>
        <div className="mt-1.5 text-sm text-muted">{body}</div>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-medium">Alasan</span>
          <textarea
            autoFocus
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            placeholder="Contoh: salah input jumlah, sudah dicatat ulang"
            className="w-full resize-none rounded-lg border border-line px-3 py-2 text-[15px] outline-none focus:border-brand focus:ring-3 focus:ring-brand/15"
          />
          <span className="mt-1 block text-xs text-muted">Minimal 5 huruf. Alasan ini tersimpan permanen dan dibaca bendahara.</span>
        </label>
        {error && <p role="alert" className="mt-3 rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>Kembali</Button>
          <Button type="submit" disabled={!valid || busy} className={danger ? "!bg-alert hover:!bg-alert/90 disabled:!bg-alert/35" : ""}>
            {busy ? "Memproses..." : confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

/** A short form in a modal. Mount it only while open, so every opening starts from fresh field values. */
export function FormDialog({ title, body, submitLabel, valid, onCancel, onSubmit, children }: {
  title: string;
  body?: ReactNode;
  submitLabel: string;
  valid: boolean;
  onCancel: () => void;
  onSubmit: () => Promise<void>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-white p-0 text-ink shadow-[var(--shadow-float)]"
    >
      <form onSubmit={submit} className="p-5">
        <h2 className="text-lg font-bold tracking-tight">{title}</h2>
        {body && <p className="mt-1.5 text-sm text-muted">{body}</p>}
        <div className="mt-4 space-y-4">{children}</div>
        {error && <p role="alert" className="mt-4 rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>Kembali</Button>
          <Button type="submit" disabled={!valid || busy}>{busy ? "Menyimpan..." : submitLabel}</Button>
        </div>
      </form>
    </dialog>
  );
}
