import type { ReactNode } from "react";
import { Wordmark } from "./Brand";

/** Everything before the app itself: one form under the cover colour. */
export function AuthPage({ title, intro, children, footer }: { title: string; intro: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="bg-paper flex min-h-full flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[27rem] overflow-hidden rounded-lg border border-ink/25 bg-white">
        <div className="cover px-6 py-5 sm:px-9"><Wordmark /></div>
        <div className="px-6 pb-8 pt-7 sm:px-9">
          <h1 className="text-[28px] font-semibold leading-tight">{title}</h1>
          <p className="mb-6 mt-1.5 text-sm text-muted">{intro}</p>
          {children}
        </div>
        {footer && <p className="border-t border-line bg-paper px-6 py-4 text-sm text-muted sm:px-9">{footer}</p>}
      </div>
    </main>
  );
}
