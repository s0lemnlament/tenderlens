import type { PersonaId } from "../lib/server/agents/personas.ts";

/** How each AI forecaster looks in the UI: avatar initials and its color. */
export const AGENT_STYLE: Record<PersonaId, { initials: string; bg: string }> = {
  "stats-nerd": { initials: "SN", bg: "bg-agent-stats" },
  "hype-believer": { initials: "HB", bg: "bg-agent-hype" },
  skeptic: { initials: "SK", bg: "bg-agent-skeptic" },
};
