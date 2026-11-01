/**
 * The play deck: questions with AI forecasts as plain data the browser can hold,
 * plus the pure game logic the screens share. Probabilities are 0–1 here.
 */
import type { PersonaId } from "./server/agents/personas.ts";
import type { Category } from "./server/agents/prediction.ts";
import { headToHead, pointsFor, type Outcome } from "./scoring.ts";

export type DeckAgent =
  | {
      personaId: PersonaId;
      name: string;
      model: string;
      probability: number;
      reasoning: string;
      /** Present when the number is the middle of several runs. */
      runs?: { count: number; min: number; max: number };
    }
  | { personaId: PersonaId; name: string; error: string };

export interface DeckSource {
  url: string;
  domain: string;
  date: string | null;
  text: string;
}

export interface DeckQuestion {
  id: string;
  title: string;
  resolutionCriteria: string;
  deadline: string;
  category?: Category;
  agents: DeckAgent[];
  sources: DeckSource[];
  /** Research ran but its sources could not be verified, so none are shown. */
  sourcesHidden: boolean;
}

export type AnsweredAgent = Extract<DeckAgent, { probability: number }>;

export function answeredAgents(q: DeckQuestion): AnsweredAgent[] {
  return q.agents.filter((a): a is AnsweredAgent => "probability" in a);
}

/** Mean of the agents that answered, or null when none did. */
export function consensus(q: DeckQuestion): number | null {
  const ok = answeredAgents(q);
  return ok.length ? ok.reduce((sum, a) => sum + a.probability, 0) / ok.length : null;
}

/** A word for how sure a forecast is, shown under the big number. */
export function confidenceWord(p: number): string {
  if (p <= 0.05) return "No way";
  if (p < 0.35) return "Unlikely";
  if (p <= 0.65) return "Coin flip";
  if (p < 0.95) return "Likely";
  return "Sure thing";
}

/** How the player's number compares to the AI average, in whole points. */
export function versusAi(player: number, ai: number): string {
  const diff = Math.round(player * 100) - Math.round(ai * 100);
  if (Math.abs(diff) <= 2) return "right with the AIs. Safe play.";
  const side = diff > 0 ? "above" : "below";
  const flavor = Math.abs(diff) >= 20 ? "Bold move." : "Small edge.";
  return `${Math.abs(diff)} pts ${side} the AIs. ${flavor}`;
}

export interface ScoreLine {
  id: "you" | PersonaId;
  name: string;
  probability: number;
  points: number;
}

export interface Showdown {
  lines: ScoreLine[];
  you: ScoreLine;
  /** How many AIs the player beat, tied and lost to. */
  wins: number;
  ties: number;
  losses: number;
}

/** What everyone would score if the question resolved to `outcome`, best first. */
export function showdown(q: DeckQuestion, player: number, outcome: Outcome): Showdown {
  const you: ScoreLine = {
    id: "you",
    name: "You",
    probability: player,
    points: pointsFor(player, outcome),
  };
  const agents = answeredAgents(q);
  const lines = [
    you,
    ...agents.map((a) => ({
      id: a.personaId,
      name: a.name,
      probability: a.probability,
      points: pointsFor(a.probability, outcome),
    })),
  ].sort((a, b) => b.points - a.points);
  const results = agents.map((a) => headToHead(player, a.probability, outcome));
  return {
    lines,
    you,
    wins: results.filter((r) => r === "win").length,
    ties: results.filter((r) => r === "tie").length,
    losses: results.filter((r) => r === "loss").length,
  };
}

/** Headline for the result card. */
export function showdownHeadline(s: Pick<Showdown, "wins" | "ties" | "losses">): string {
  const total = s.wins + s.ties + s.losses;
  if (total === 0) return "No AI to beat";
  if (s.wins === total) return total === 1 ? "You beat the AI" : `You beat all ${total} AIs`;
  if (s.wins === 0 && s.ties === 0) return "The AIs got you";
  if (s.wins === 0) return "Dead even with the AIs";
  return `You beat ${s.wins} of ${total} AIs`;
}

/** "+81", "0", "−39" with a real minus sign. */
export function signedPoints(points: number): string {
  if (points > 0) return `+${points}`;
  if (points < 0) return `−${Math.abs(points)}`;
  return "0";
}
