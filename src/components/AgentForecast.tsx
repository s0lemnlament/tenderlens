import type { ReactNode } from "react";
import type { PersonaId } from "../lib/server/agents/personas.ts";
import { AGENT_STYLE } from "./agent-style.ts";

export function AgentAvatar({ personaId }: { personaId: PersonaId }) {
  const style = AGENT_STYLE[personaId];
  return (
    <span
      aria-hidden="true"
      className={`flex size-10 flex-none items-center justify-center rounded-avatar font-display text-[15px] font-extrabold text-night ${style.bg}`}
    >
      {style.initials}
    </span>
  );
}

/**
 * One AI forecaster: avatar, name, its probability (0–100) and a bar.
 * `percent` is null when the agent has no number; `children` go under the bar.
 */
export function AgentForecastRow({
  personaId,
  name,
  note,
  percent,
  children,
}: {
  personaId: PersonaId;
  name: string;
  note?: string;
  percent: number | null;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <AgentAvatar personaId={personaId} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-sm font-semibold">
          <span className="min-w-0 truncate">
            {name}
            {note && <span className="ml-2 text-xs font-medium text-muted">{note}</span>}
          </span>
          {percent !== null && (
            <span className="font-display text-lg font-extrabold">{percent}%</span>
          )}
        </div>
        {percent !== null && (
          <div className="h-2 rounded-full bg-night">
            <div
              className={`h-2 rounded-full ${AGENT_STYLE[personaId].bg}`}
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
        {children}
      </div>
    </li>
  );
}
