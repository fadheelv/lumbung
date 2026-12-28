import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";

type Tone = "ok" | "alert";
interface Toast { id: number; tone: Tone; text: string }
const Ctx = createContext<(text: string, tone?: Tone) => void>(() => undefined);

/** One quiet confirmation after an action, gone after a few seconds. Under the header on a phone, where the buttons are at the bottom; in the corner on a desktop. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((text: string, tone: Tone = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, tone, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "alert" ? 6000 : 3200);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4.25rem)] z-50 flex flex-col items-center gap-2 px-4 lg:inset-x-auto lg:top-auto lg:bottom-6 lg:right-6 lg:items-end">
        {toasts.map((t) => (
          <p key={t.id} className="flex max-w-sm animate-toast-in items-center gap-2.5 rounded-lg bg-ink px-4 py-3 text-sm font-medium text-white shadow-[var(--shadow-float)]">
            {t.tone === "ok" ? <CircleCheck size={17} className="shrink-0 text-highlight" aria-hidden /> : <CircleAlert size={17} className="shrink-0 text-[#ff9b8f]" aria-hidden />}
            {t.text}
          </p>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
