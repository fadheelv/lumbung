/**
 * The Lumbung mark: a rice barn as built in Java and Sunda, on stilts, with walls that lean out under a steep roof.
 * One colour, taken from the text around it, plus the gold eave. Same drawing as public/icon.svg.
 */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="4 6 56 56" aria-hidden>
      <path d="M32 8 56 30H8z" fill="currentColor" />
      <path d="M8 31.5h48" stroke="var(--color-grain)" strokeWidth="3" />
      <path fillRule="evenodd" d="M13 35h38l-5 17v8h-4v-8H22v8h-4v-8zm15 5v8h8v-8z" fill="currentColor" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-xl font-semibold">Lumbung</span>
    </span>
  );
}
