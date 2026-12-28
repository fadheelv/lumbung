import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useState } from "react";
import { ChevronDown } from "lucide-react";

/*
 * Built like a page in a cash book: a strong rule opens a section, thin rules separate lines, totals get a double
 * rule. Structure comes from those and from alignment, not from boxes. Teal is only for actions and the current choice.
 * No drop shadows on panels, no icon tiles, no hover lifts.
 */

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-dark disabled:bg-brand/35",
  secondary: "bg-white text-ink border border-ink/30 hover:border-ink/60 hover:bg-paper disabled:opacity-50",
  danger: "bg-white text-alert border border-alert/30 hover:bg-alert-soft disabled:opacity-50",
  ghost: "text-muted hover:text-ink hover:bg-ink/5",
};

export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold transition-colors ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const CONTROL =
  "min-h-11 w-full rounded-lg border border-ink/30 bg-white px-3 text-base outline-none transition-colors placeholder:text-muted/70 disabled:bg-ink/5 focus:border-brand focus:ring-3 focus:ring-brand/15";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${CONTROL} ${props.className ?? ""}`} />;
}

/** Shown on request instead of asked for twice: easier to get right on a small keyboard. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <Input autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} type={shown ? "text" : "password"} className="pr-24" />
      <button
        type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label="Lihat kata sandi"
        className="absolute inset-y-1 right-1 rounded-md px-2.5 text-sm font-medium text-brand hover:bg-brand-soft"
      >
        {shown ? "Tutup" : "Lihat"}
      </button>
    </span>
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  // The browser's own arrow sits against the edge and indents the text, so draw one that lines up with the inputs.
  return (
    <span className="relative block">
      <select {...props} className={`${CONTROL} cursor-pointer appearance-none truncate pr-10 ${props.className ?? ""}`} />
      <ChevronDown size={18} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
    </span>
  );
}

/** A section under a strong rule. `flush` frames a list that runs edge to edge, `quiet` is a tinted side note. */
export function Card({ children, className = "", flush = false, quiet = false }: { children: ReactNode; className?: string; flush?: boolean; quiet?: boolean }) {
  return <section className={`${quiet ? "bg-paper" : flush ? "border border-line bg-white" : "border-t-2 border-ink pt-4"} ${quiet && !flush ? "p-5" : ""} ${className}`}>{children}</section>;
}

export function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="text-base font-semibold">{children}</h2>
      {aside && <div className="text-xs text-muted">{aside}</div>}
    </div>
  );
}

export type Tone = "brand" | "ok" | "grain" | "alert" | "plain";
const TONE_TEXT: Record<Tone, string> = {
  brand: "text-brand",
  ok: "text-ok",
  grain: "text-grain-ink",
  alert: "text-alert",
  plain: "text-muted",
};

/** A short status word, outlined like a rubber stamp. Colour carries the meaning, so the word must too. */
export function Badge({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain"; children: ReactNode }) {
  const t: Tone = ({ ok: "ok", wait: "grain", bad: "alert", plain: "plain" } as const)[tone];
  return <span className={`inline-block whitespace-nowrap rounded-md border border-current px-1.5 text-xs font-medium ${TONE_TEXT[t]}`}>{children}</span>;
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
      <span className={`border-b-[3px] border-double border-ink/70 pb-0.5 font-semibold tabular-nums ${size === "lg" ? "text-2xl tracking-tight" : "text-base"}`}>
        {children}
      </span>
    </div>
  );
}

export function PageHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-7 hidden items-end justify-between gap-4 lg:flex">
      <div>
        <h1 className="text-[30px] font-semibold leading-tight">{title}</h1>
        {meta && <p className="mt-1 text-sm text-muted">{meta}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="border-y border-line py-8">
      <p className="max-w-md text-sm text-muted">{children}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Keyboard shortcut hint. Desktop only: phones have no keyboard to hint at. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="hidden min-w-5 rounded border border-line border-b-2 bg-white px-1 text-center font-sans text-xs font-medium leading-5 text-muted lg:inline-block">
      {children}
    </kbd>
  );
}

/** What this page is showing: an underlined row under the title. Scrolls sideways on a phone instead of wrapping. */
export function Tabs<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void;
}) {
  // On a phone the row is wider than the screen, and the chosen tab may be one that was opened from elsewhere.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>("[aria-checked=true]");
    if (!el || !tab) return;
    const a = el.getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    if (b.left < a.left + 16) el.scrollLeft += b.left - a.left - 16;
    else if (b.right > a.right - 16) el.scrollLeft += b.right - a.right + 16;
  }, [value]);
  return (
    <div ref={row} className="-mx-4 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] lg:mx-0 lg:px-0">
      <div role="radiogroup" aria-label={label} className="flex w-max gap-7">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              type="button" role="radio" aria-checked={on} key={o.value}
              onClick={() => onChange(o.value)}
              className={`-mb-px inline-flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-2 text-sm font-medium transition-colors focus-visible:outline-offset-[-2px] ${on ? "border-brand text-brand" : "border-transparent text-muted hover:border-ink/20 hover:text-ink"}`}
            >
              {o.label}
              {o.count !== undefined && <span className="text-xs font-normal text-muted">{o.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A second, smaller choice inside a tab. */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-lg border border-ink/30">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            type="button" role="radio" aria-checked={on} key={o.value} onClick={() => onChange(o.value)}
            className={`inline-flex min-h-10 items-center gap-1.5 border-l border-ink/30 px-4 text-sm font-medium transition-colors first:border-l-0 ${on ? "bg-brand text-white" : "text-muted hover:text-ink"}`}
          >
            {o.label}
            {o.count !== undefined && <span className={`text-xs tabular-nums text-muted`}>{o.count}</span>}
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

/** Nothing is ever deleted, only switched off. */
export function ActiveToggle({ active, onChange, hint }: { active: boolean; onChange: (v: boolean) => void; hint: string }) {
  return (
    <label className="flex items-start gap-2.5 border-t border-line pt-4">
      <input type="checkbox" checked={active} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand" />
      <span><span className="block text-sm font-medium">Aktif</span><span className="block text-xs text-muted">{hint}</span></span>
    </label>
  );
}
