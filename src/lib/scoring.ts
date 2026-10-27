/**
 * Scoring for resolved yes/no questions. Pure functions: no I/O, safe on server and client.
 *
 * Every probability is the chance of YES, from 0 to 1. An outcome is `true` when the
 * question resolved YES.
 */

export type Probability = number;
export type Outcome = boolean;
export type H2HResult = "win" | "loss" | "tie";

/** Points for a perfect call. A 50/50 guess earns 0; a fully confident wrong call loses 3x this. */
export const POINTS_SCALE = 100;

/** Brier differences smaller than this count as a tie (absorbs float noise like 0.1 + 0.2). */
export const TIE_EPSILON = 1e-9;

export function assertProbability(p: unknown, label = "Probability"): asserts p is Probability {
  if (typeof p !== "number") {
    throw new TypeError(`${label} must be a number between 0 and 1, got ${typeof p} ${String(p)}`);
  }
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    throw new RangeError(`${label} must be a number between 0 and 1, got ${p}`);
  }
}

export function assertOutcome(o: unknown, label = "Outcome"): asserts o is Outcome {
  if (typeof o !== "boolean") {
    throw new TypeError(`${label} must be a boolean, got ${typeof o} ${String(o)}`);
  }
}

/** Brier score: 0 is perfect, 0.25 is a coin flip, 1 is the worst possible. */
export function brierScore(p: Probability, outcome: Outcome): number {
  assertProbability(p);
  assertOutcome(outcome);
  return (p - (outcome ? 1 : 0)) ** 2;
}

/**
 * Human-friendly points: a sure, correct call earns 100 points, a 50/50 guess earns 0, and the
 * more sure you were of a wrong call, the more points you lose.
 *
 * It is a rescaled Brier score, so the best strategy is always to give your honest belief.
 */
export function pointsFor(p: Probability, outcome: Outcome): number {
  const points = Math.round(POINTS_SCALE * (1 - 4 * brierScore(p, outcome)));
  return points === 0 ? 0 : points; // normalise -0
}

/** Who was closer on one question: lower Brier wins. */
export function headToHead(
  playerP: Probability,
  opponentP: Probability,
  outcome: Outcome,
): H2HResult {
  assertProbability(playerP, "Player probability");
  assertProbability(opponentP, "Opponent probability");
  const diff = brierScore(playerP, outcome) - brierScore(opponentP, outcome);
  if (Math.abs(diff) < TIE_EPSILON) return "tie";
  return diff < 0 ? "win" : "loss";
}

export interface ResolvedPrediction {
  questionId: string;
  outcome: Outcome;
  /** The player's probability. The player can be a human or an agent. */
  probability: Probability;
  /** Opponent id → that opponent's probability. Opponents who skipped the question are absent. */
  opponents: Record<string, Probability>;
}

export interface H2HRecord {
  wins: number;
  losses: number;
  ties: number;
}

export interface PlayerRecord {
  questions: number;
  /** Sum of rounded per-question points, so the profile visibly adds up. */
  totalPoints: number;
  /** Unrounded mean Brier score, or null with no questions. */
  averageBrier: number | null;
  vs: Record<string, H2HRecord>;
}

export function aggregateRecord(items: ResolvedPrediction[]): PlayerRecord {
  const seen = new Set<string>();
  // A Map, not a plain object: opponent ids like "constructor" or "__proto__" must not hit
  // Object.prototype.
  const vs = new Map<string, H2HRecord>();
  let totalPoints = 0;
  let brierSum = 0;

  for (const item of items) {
    const where = `question ${item.questionId}`;
    if (seen.has(item.questionId)) {
      throw new Error(`Duplicate question id in record: ${item.questionId}`);
    }
    seen.add(item.questionId);

    assertProbability(item.probability, `Probability for ${where}`);
    assertOutcome(item.outcome, `Outcome for ${where}`);
    if (item.opponents === null || typeof item.opponents !== "object") {
      throw new TypeError(`Opponents for ${where} must be an object`);
    }
    totalPoints += pointsFor(item.probability, item.outcome);
    brierSum += brierScore(item.probability, item.outcome);

    for (const [opponentId, opponentP] of Object.entries(item.opponents)) {
      assertProbability(opponentP, `Probability of ${opponentId} for ${where}`);
      const result = headToHead(item.probability, opponentP, item.outcome);
      let record = vs.get(opponentId);
      if (!record) {
        record = { wins: 0, losses: 0, ties: 0 };
        vs.set(opponentId, record);
      }
      if (result === "win") record.wins++;
      else if (result === "loss") record.losses++;
      else record.ties++;
    }
  }

  return {
    questions: items.length,
    totalPoints,
    averageBrier: items.length ? brierSum / items.length : null,
    // Object.fromEntries defines own properties, so even a "__proto__" id is stored as data.
    vs: Object.fromEntries(vs),
  };
}
