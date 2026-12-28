/** The Lumbung mark: a granary with a gold roof line. Same shape as public/icon.svg; colours follow the theme. */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--color-brand)" />
      <path d="M14 30 32 16l18 14v20H14z" fill="var(--color-paper)" />
      <rect x="26" y="36" width="12" height="14" rx="2" fill="var(--color-brand)" />
      <path d="M20 30h24" stroke="var(--color-grain)" strokeWidth="3" />
    </svg>
  );
}

export function Wordmark({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className={`text-xl font-extrabold tracking-tight ${light ? "text-white" : "text-ink"}`}>Lumbung</span>
    </span>
  );
}

/** A single wheat ear, drawn once and repeated by <GrainField/>. */
function Ear({ x, y, s = 1, o = 1 }: { x: number; y: number; s?: number; o?: number }) {
  const grains = [0, 1, 2, 3, 4];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} opacity={o} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M0 0v150" />
      {grains.map((i) => (
        <g key={i}>
          <path d={`M0 ${22 + i * 16}c-14-2-20-12-20-22 12 0 20 8 20 22z`} />
          <path d={`M0 ${22 + i * 16}c14-2 20-12 20-22-12 0-20 8-20 22z`} />
        </g>
      ))}
      <path d="M0 0c-3-8-3-14 0-22 3 8 3 14 0 22z" />
    </g>
  );
}

/** Decorative field of wheat ears for the login panel. Pure SVG, no image to download or cache. */
export function GrainField({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 480 360" className={className} aria-hidden preserveAspectRatio="xMidYMax slice">
      <Ear x={40} y={190} s={1.1} o={0.5} />
      <Ear x={110} y={150} s={1.4} o={0.7} />
      <Ear x={190} y={200} s={1} o={0.45} />
      <Ear x={260} y={130} s={1.6} o={0.8} />
      <Ear x={340} y={185} s={1.2} o={0.55} />
      <Ear x={410} y={140} s={1.5} o={0.7} />
      <Ear x={460} y={210} s={0.9} o={0.4} />
    </svg>
  );
}
