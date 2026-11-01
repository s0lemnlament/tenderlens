import type { CSSProperties, ReactNode } from "react";
import type { PersonaId } from "../lib/server/agents/personas.ts";
import { AGENT_STYLE } from "./agent-style.ts";

const AVATAR_SIZE = {
  md: "size-10 rounded-avatar text-[15px]",
  lg: "size-14 rounded-tile text-xl",
} as const;

/** Rounded square with initials; `bg` is a Tailwind background class. */
export function Avatar({
  label,
  bg,
  size = "md",
}: {
  label: string;
  bg: string;
  size?: keyof typeof AVATAR_SIZE;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex flex-none items-center justify-center font-display font-extrabold text-night ${AVATAR_SIZE[size]} ${bg}`}
    >
      {label}
    </span>
  );
}

export function AgentAvatar({
  personaId,
  size,
}: {
  personaId: PersonaId;
  size?: keyof typeof AVATAR_SIZE;
}) {
  const style = AGENT_STYLE[personaId];
  return <Avatar label={style.initials} bg={style.bg} size={size} />;
}

export function YouAvatar() {
  return <Avatar label="YOU" bg="bg-sun" />;
}

/**
 * One forecaster row: avatar, name, a probability (0–100) and a bar.
 * `percent` is null when there is no number; `children` go under the bar.
 * `delayMs` staggers the entrance animation when rows reveal one by one.
 */
export function ForecastRow({
  avatar,
  barClass,
  name,
  note,
  percent,
  delayMs,
  highlight = false,
  children,
}: {
  avatar: ReactNode;
  barClass: string;
  name: string;
  note?: string;
  percent: number | null;
  delayMs?: number;
  highlight?: boolean;
  children?: ReactNode;
}) {
  const animated = delayMs !== undefined;
  const delay: CSSProperties | undefined = animated
    ? { animationDelay: `${delayMs}ms` }
    : undefined;
  return (
    <li
      className={`flex gap-3 ${animated ? "animate-rise" : ""} ${highlight ? "-mx-2 rounded-tile bg-raised p-2" : ""}`}
      style={delay}
    >
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-sm font-semibold">
          <span className="min-w-0 truncate">
            {name}
            {note && <span className="ml-2 text-xs font-medium text-muted">{note}</span>}
          </span>
          {percent !== null && (
            <span className="font-display text-lg font-extrabold tabular-nums">{percent}%</span>
          )}
        </div>
        {percent !== null && (
          <div className="h-2 rounded-full bg-night">
            <div
              className={`h-2 origin-left rounded-full ${barClass} ${animated ? "animate-grow" : ""}`}
              style={{ width: `${percent}%`, ...delay }}
            />
          </div>
        )}
        {children}
      </div>
    </li>
  );
}

export function AgentForecastRow({
  personaId,
  ...rest
}: { personaId: PersonaId } & Omit<Parameters<typeof ForecastRow>[0], "avatar" | "barClass">) {
  return (
    <ForecastRow
      avatar={<AgentAvatar personaId={personaId} />}
      barClass={AGENT_STYLE[personaId].bg}
      {...rest}
    />
  );
}
