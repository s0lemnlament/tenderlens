import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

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

/** Logo bar shared by every screen; `aside` fills the right side (progress, status). */
export function AppHeader({ aside }: { aside?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <Link href="/" className="font-display text-[22px] font-extrabold tracking-tight">
        outpredict
      </Link>
      {aside}
    </header>
  );
}

const BUTTON_VARIANT = {
  /** The one main action on a screen: yellow, pressable. */
  primary:
    "h-[58px] rounded-button bg-sun font-display text-xl font-extrabold text-night shadow-press active:translate-y-1.5 active:shadow-none",
  /** Second strong action, e.g. share. */
  light:
    "h-[58px] rounded-button bg-ink font-display text-lg font-extrabold text-night shadow-press-light active:translate-y-1.5 active:shadow-none",
  ghost:
    "h-11 rounded-[14px] border-2 border-line text-sm font-semibold text-ink hover:border-muted",
} as const;

export type ButtonVariant = keyof typeof BUTTON_VARIANT;

export function buttonClass(variant: ButtonVariant = "ghost", extra = ""): string {
  return `inline-flex items-center justify-center gap-2 px-5 transition-[transform,box-shadow,border-color] duration-100 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON_VARIANT[variant]} ${extra}`;
}

export function Button({
  variant,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type="button" className={buttonClass(variant, className)} {...props} />;
}

/** Card surface used for every block on the dark ground. */
export function Card({
  as: Tag = "section",
  className = "",
  children,
}: {
  as?: "section" | "div" | "article";
  className?: string;
  children: ReactNode;
}) {
  return <Tag className={`rounded-card bg-card p-[18px] ${className}`}>{children}</Tag>;
}

/** Small stat tile: label over a big number. */
export function StatTile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-tile bg-card p-3">
      <span className="text-[11px] font-semibold text-muted">{label}</span>
      <span className="font-display text-xl font-extrabold tabular-nums">{value}</span>
    </div>
  );
}
