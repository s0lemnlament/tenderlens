import type { ReactNode } from "react";

const PILL_TONE = {
  mint: "bg-mint font-bold text-night",
  sun: "bg-sun font-bold text-night",
  raised: "bg-raised font-semibold text-muted",
} as const;

export function Pill({
  tone = "raised",
  children,
}: {
  tone?: keyof typeof PILL_TONE;
  children: ReactNode;
}) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs whitespace-nowrap ${PILL_TONE[tone]}`}>
      {children}
    </span>
  );
}

/** Logo bar shared by every screen; `aside` fills the right side (streak, status). */
export function AppHeader({ aside }: { aside?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <span className="font-display text-[22px] font-extrabold tracking-tight">outpredict</span>
      {aside}
    </header>
  );
}
