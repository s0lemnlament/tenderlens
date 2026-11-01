/**
 * Pure helpers for running each persona several times on the same question and dossier and
 * combining the samples into one forecast, to cut run-to-run noise. No network or I/O here.
 */
import type { PersonaId } from "./personas.ts";
import type { PredictionResult } from "./predict.ts";

export const AGGREGATION_METHODS = ["median", "mean", "trimmed-mean", "logit-mean"] as const;
export type AggregationMethod = (typeof AGGREGATION_METHODS)[number];
export const DEFAULT_METHOD: AggregationMethod = "median";

export const DEFAULT_SAMPLES = 3;
export const MAX_SAMPLES = 5;
export const SAMPLES_ENV_VAR = "AGENT_SAMPLES";

/** Logit-mean clamps to this range so 0 and 1 don't become infinities. */
const LOGIT_CLAMP = 0.01;

export interface Spread {
  min: number;
  max: number;
  /** Population standard deviation; 0 for a single sample. */
  sd: number;
}

/** One successful forecast sample, tagged with its position in the run. */
export interface SampleResult extends PredictionResult {
  sampleIndex: number;
}

/**
 * A persona's combined forecast. Probability is the aggregate; reasoning, sources and model come
 * from the representative sample (the one closest to the aggregate). Usage sums the successful
 * samples; failed samples' cost is only in the call logs.
 */
export interface EnsembleResult extends PredictionResult {
  samples: SampleResult[];
  /** Reasons the failed samples gave, in sample order. */
  failures: string[];
  samplesRequested: number;
  method: AggregationMethod;
  spread: Spread;
  /** sampleIndex of the sample whose reasoning is shown. */
  representativeSample: number;
}

export class SamplesConfigError extends Error {
  override name = "SamplesConfigError";
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Combines 0..1 probabilities. Throws on an empty list. */
export function aggregate(probabilities: number[], method: AggregationMethod): number {
  if (probabilities.length === 0) throw new RangeError("Nothing to aggregate");
  const sorted = [...probabilities].sort((a, b) => a - b);
  switch (method) {
    case "median":
      return median(sorted);
    case "mean":
      return mean(sorted);
    case "trimmed-mean": {
      // Drops the lowest and highest 20% (at least one each side once there are 3+ samples).
      const cut = sorted.length >= 3 ? Math.max(1, Math.floor(sorted.length * 0.2)) : 0;
      return mean(sorted.slice(cut, sorted.length - cut));
    }
    case "logit-mean": {
      const logits = sorted.map((p) => {
        const c = Math.min(1 - LOGIT_CLAMP, Math.max(LOGIT_CLAMP, p));
        return Math.log(c / (1 - c));
      });
      return 1 / (1 + Math.exp(-mean(logits)));
    }
  }
}

export function spread(probabilities: number[]): Spread {
  if (probabilities.length === 0) throw new RangeError("No samples");
  const m = mean(probabilities);
  const variance = mean(probabilities.map((p) => (p - m) ** 2));
  return {
    min: Math.min(...probabilities),
    max: Math.max(...probabilities),
    sd: Math.sqrt(variance),
  };
}

/** Index of the probability closest to `value`; ties go to the lowest index. */
export function representativeIndex(probabilities: number[], value: number): number {
  let best = 0;
  for (let i = 1; i < probabilities.length; i++) {
    if (Math.abs(probabilities[i] - value) < Math.abs(probabilities[best] - value)) best = i;
  }
  return best;
}

/** Fewest successful samples a persona needs: a strict majority (1 of 1, 2 of 2, 2 of 3, 3 of 4). */
export function minSuccesses(samples: number): number {
  return Math.floor(samples / 2) + 1;
}

/** Parses a sample count (env or CLI). Empty means the default. Errors never echo the value. */
export function parseSamples(value: string | undefined, source = SAMPLES_ENV_VAR): number {
  const raw = value?.trim();
  if (!raw) return DEFAULT_SAMPLES;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_SAMPLES) {
    throw new SamplesConfigError(`${source} must be a whole number from 1 to ${MAX_SAMPLES}`);
  }
  return n;
}

export function resolveSamples(env: Record<string, string | undefined>): number {
  return parseSamples(env[SAMPLES_ENV_VAR]);
}

/**
 * Upper-bound cost per forecaster call and per research run (including its retry), in USD, from
 * live runs in Oct 2026. Each sample may make 2 calls: predict() retries once on invalid output.
 */
export const COST_BOUNDS = { forecasterCall: 0.005, callsPerSample: 2, research: 0.015 } as const;

/** Worst-case cost of one ensemble round for all personas. */
export function maxRoundCostUsd(samples: number, personas: number): number {
  return samples * personas * COST_BOUNDS.callsPerSample * COST_BOUNDS.forecasterCall;
}

/** Worst-case cost estimate printed before paid runs; real prices may differ. */
export function estimateMaxCostUsd(args: {
  reps: number;
  samples: number;
  personas: number;
  research: boolean;
}): number {
  const forecasts = args.reps * maxRoundCostUsd(args.samples, args.personas);
  return forecasts + (args.research ? COST_BOUNDS.research : 0);
}

/** Builds the combined result from successful samples (at least one). */
export function combineSamples(
  personaId: PersonaId,
  samples: SampleResult[],
  failures: string[],
  samplesRequested: number,
  method: AggregationMethod = DEFAULT_METHOD,
): EnsembleResult {
  if (samples.length === 0) throw new RangeError("No successful samples");
  const probabilities = samples.map((s) => s.probability);
  const probability = aggregate(probabilities, method);
  const rep = samples[representativeIndex(probabilities, probability)];
  const costs = samples.map((s) => s.usage.costUsd);
  return {
    probability,
    reasoning: rep.reasoning,
    sources: rep.sources,
    personaId,
    model: rep.model,
    fake: samples.some((s) => s.fake),
    usage: {
      inputTokens: samples.reduce((sum, s) => sum + s.usage.inputTokens, 0),
      outputTokens: samples.reduce((sum, s) => sum + s.usage.outputTokens, 0),
      costUsd: costs.some((c) => c === null)
        ? null
        : costs.reduce((sum: number, c) => sum + (c ?? 0), 0),
    },
    latencyMs: Math.max(...samples.map((s) => s.latencyMs)),
    samples,
    failures,
    samplesRequested,
    method,
    spread: spread(probabilities),
    representativeSample: rep.sampleIndex,
  };
}

const pct = (p: number) => Math.round(p * 100);

/** One-line description of how a forecast was formed, e.g. "median of 3 (42–56%, sd 6pp)". */
export function describeEnsemble(e: EnsembleResult): string {
  if (e.samplesRequested === 1) return "1 run";
  const of =
    e.samples.length === e.samplesRequested
      ? `${e.samplesRequested}`
      : `${e.samples.length} of ${e.samplesRequested}`;
  return `${e.method} of ${of} (${pct(e.spread.min)}–${pct(e.spread.max)}%, sd ${pct(e.spread.sd)}pp)`;
}
