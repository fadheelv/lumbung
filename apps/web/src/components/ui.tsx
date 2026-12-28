import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

/*
 * The UI is a cash book, not a dashboard kit: flat white sheets with hairline borders, figures in tabular
 * numerals aligned right, and accounting conventions (a single rule above a total, a double rule under it).
 * No drop shadows on panels, no icon tiles, no hover lifts.
 */

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-dark disabled:bg-brand/35",
  secondary: "bg-white text-ink border border-line hover:border-ink/30 disabled:opacity-50",
  danger: "bg-white text-alert border border-alert/30 hover:bg-alert-soft disabled:opacity-50",
  ghost: "text-muted hover:text-ink hover:bg-ink/5",
};

export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const CONTROL =
  "min-h-10 w-full rounded-lg border border-line bg-white px-3 text-[15px] outline-none transition-colors placeholder:text-muted/70 disabled:bg-ink/5 focus:border-brand focus:ring-3 focus:ring-brand/15";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${CONTROL} ${props.className ?? ""}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${CONTROL} ${props.className ?? ""}`} />;
}

/** A sheet of the book. Pass `flush` when the content (a table) runs edge to edge. */
export function Card({ children, className = "", flush = false }: { children: ReactNode; className?: string; flush?: boolean }) {
  return <section className={`rounded-xl border border-line bg-white ${flush ? "" : "p-5"} ${className}`}>{children}</section>;
}

export function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {aside && <div className="text-xs text-muted">{aside}</div>}
    </div>
  );
}

export type Tone = "brand" | "ok" | "grain" | "alert" | "plain";
const TONE_TEXT: Record<Tone, string> = {
  brand: "bg-brand-soft text-brand",
  ok: "bg-ok-soft text-ok",
  grain: "bg-grain-soft text-grain-ink",
  alert: "bg-alert-soft text-alert",
  plain: "bg-ink/5 text-muted",
};

/** A short status word. Square-ish, quiet; colour carries the meaning, so the word must too. */
export function Badge({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain"; children: ReactNode }) {
  const t: Tone = ({ ok: "ok", wait: "grain", bad: "alert", plain: "plain" } as const)[tone];
  return <span className={`inline-block whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${TONE_TEXT[t]}`}>{children}</span>;
}

/** Rupiah, always in tabular figures so columns line up. */
export function Money({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{children}</span>;
}

/** Accounting total: a rule above, a double rule below. */
export function TotalLine({ label, children, size = "lg" }: { label: string; children: ReactNode; size?: "md" | "lg" }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-ink/70 pt-2">
      <span className="text-sm font-medium">{label}</span>
      <span className={`border-b-[3px] border-double border-ink/70 pb-0.5 font-bold tabular-nums ${size === "lg" ? "text-2xl tracking-tight" : "text-base"}`}>
        {children}
      </span>
    </div>
  );
}

export function PageHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 hidden items-end justify-between gap-4 border-b border-line pb-4 lg:flex">
      <div>
        <h1 className="text-[26px] font-bold leading-tight tracking-tight">{title}</h1>
        {meta && <p className="mt-1 text-sm text-muted">{meta}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-6 py-10 text-center">
      <p className="mx-auto max-w-sm text-sm text-muted">{children}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Keyboard shortcut hint. Desktop only: phones have no keyboard to hint at. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="hidden min-w-5 rounded border border-line border-b-2 bg-white px-1 text-center font-sans text-[11px] font-semibold leading-4 text-muted lg:inline-block">
      {children}
    </kbd>
  );
}

/** Pick one of a few options. Same look everywhere it appears (record kind, history filter). */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-line bg-white p-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            type="button" role="radio" aria-checked={on} key={o.value} onClick={() => onChange(o.value)}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-3 text-sm transition-colors ${on ? "bg-brand font-semibold text-white" : "font-medium text-muted hover:bg-ink/5 hover:text-ink"}`}
          >
            {o.label}
            {o.count !== undefined && <span className={`text-xs tabular-nums ${on ? "text-white/75" : "text-muted/80"}`}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Placeholder block while data loads, shaped like what is coming. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-ink/[0.06] ${className}`} aria-hidden />;
}
