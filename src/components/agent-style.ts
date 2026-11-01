import type { PersonaId } from "../lib/server/agents/personas.ts";

/** How each AI forecaster looks in the UI. Text classes pair with `bg` for markers. */
export const AGENT_STYLE: Record<
  PersonaId,
  { initials: string; bg: string; text: string; tagline: string; traits: string[] }
> = {
  "stats-nerd": {
    initials: "SN",
    bg: "bg-agent-stats",
    text: "text-agent-stats",
    tagline: "Trusts base rates, not headlines.",
    traits: ["Base rates first", "Hates hype", "Rarely past 95%"],
  },
  "hype-believer": {
    initials: "HB",
    bg: "bg-agent-hype",
    text: "text-agent-hype",
    tagline: "Reads momentum, buzz and fan energy.",
    traits: ["Rides trends", "Big names move it", "Says it with conviction"],
  },
  skeptic: {
    initials: "SK",
    bg: "bg-agent-skeptic",
    text: "text-agent-skeptic",
    tagline: "Looks for every reason it won't happen.",
    traits: ["Delays happen", "Promises slip", "Admits a slam dunk"],
  },
};
