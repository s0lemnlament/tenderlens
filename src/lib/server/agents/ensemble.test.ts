import { describe, expect, it } from "vitest";
import {
  aggregate,
  combineSamples,
  describeEnsemble,
  estimateMaxCostUsd,
  minSuccesses,
  parseSamples,
  representativeIndex,
  resolveSamples,
  SamplesConfigError,
  spread,
  type SampleResult,
} from "./ensemble.ts";

function sample(i: number, p: number, cost: number | null = 0.001): SampleResult {
  return {
    sampleIndex: i,
    probability: p,
    reasoning: `r${i}`,
    personaId: "skeptic",
    model: "m",
    fake: false,
    usage: { inputTokens: 10, outputTokens: 5, costUsd: cost },
    latencyMs: 100 * (i + 1),
  };
}

describe("aggregate", () => {
  it("median of 3 and even count", () => {
    expect(aggregate([0.42, 0.56, 0.49], "median")).toBe(0.49);
    expect(aggregate([0.2, 0.4, 0.6, 0.8], "median")).toBeCloseTo(0.5, 10);
    expect(aggregate([0.3], "median")).toBe(0.3);
  });
  it("mean", () => {
    expect(aggregate([0.2, 0.4, 0.6], "mean")).toBeCloseTo(0.4, 10);
  });
  it("trimmed-mean equals median for N=3", () => {
    const v = [0.9, 0.1, 0.4];
    expect(aggregate(v, "trimmed-mean")).toBeCloseTo(aggregate(v, "median"), 10);
  });
  it("trimmed-mean with 1 or 2 samples does not trim", () => {
    expect(aggregate([0.2, 0.6], "trimmed-mean")).toBeCloseTo(0.4, 10);
  });
  it("logit-mean clamps 0 and 1 and stays strictly inside (0,1)", () => {
    for (const v of [
      [0, 1],
      [0, 0],
      [1, 1],
      [0, 0.5, 1],
    ]) {
      const r = aggregate(v, "logit-mean");
      expect(r).toBeGreaterThan(0);
      expect(r).toBeLessThan(1);
      expect(Number.isFinite(r)).toBe(true);
    }
    expect(aggregate([0, 1], "logit-mean")).toBeCloseTo(0.5, 10);
  });
  it("does not mutate input", () => {
    const v = [0.9, 0.1, 0.5];
    aggregate(v, "median");
    expect(v).toEqual([0.9, 0.1, 0.5]);
  });
  it.each(["median", "mean", "trimmed-mean", "logit-mean"] as const)("%s throws on empty", (m) => {
    expect(() => aggregate([], m)).toThrow();
  });
});

describe("spread / representativeIndex", () => {
  it("min, max, sd", () => {
    const s = spread([0.2, 0.4, 0.6]);
    expect(s.min).toBe(0.2);
    expect(s.max).toBe(0.6);
    expect(s.sd).toBeCloseTo(Math.sqrt(0.08 / 3), 10);
  });
  it("single sample has sd 0", () => {
    expect(spread([0.7])).toEqual({ min: 0.7, max: 0.7, sd: 0 });
  });
  it("spread throws on empty", () => {
    expect(() => spread([])).toThrow();
  });
  it("picks the closest; ties go to lowest index", () => {
    expect(representativeIndex([0.1, 0.5, 0.9], 0.55)).toBe(1);
    expect(representativeIndex([0.4, 0.6], 0.5)).toBe(0);
    expect(representativeIndex([0.6, 0.4], 0.5)).toBe(0);
    expect(representativeIndex([0.3, 0.3, 0.3], 0.3)).toBe(0);
  });
});

describe("parseSamples / resolveSamples", () => {
  it("defaults to 3", () => {
    expect(parseSamples(undefined)).toBe(3);
    expect(parseSamples("")).toBe(3);
    expect(parseSamples("   ")).toBe(3);
    expect(resolveSamples({})).toBe(3);
  });
  it("accepts 1..5", () => {
    expect(parseSamples("1")).toBe(1);
    expect(parseSamples("5")).toBe(5);
    expect(resolveSamples({ AGENT_SAMPLES: "4" })).toBe(4);
  });
  it.each(["0", "6", "abc", "2.5", "-1", "1e1", "NaN"])("rejects %s without echoing it", (bad) => {
    let err: unknown;
    try {
      parseSamples(bad);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SamplesConfigError);
    const msg = (err as Error).message;
    expect(msg).toContain("AGENT_SAMPLES");
    expect(msg).not.toContain(bad);
  });
  it("uses the given source name", () => {
    expect(() => parseSamples("9", "--samples")).toThrow(/--samples/);
  });
  it("resolveSamples rejects bad env", () => {
    expect(() => resolveSamples({ AGENT_SAMPLES: "7" })).toThrow(SamplesConfigError);
  });
});

describe("minSuccesses", () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 2],
    [4, 3],
    [5, 3],
  ])("%i -> %i", (n, want) => {
    expect(minSuccesses(n)).toBe(want);
  });
});

describe("estimateMaxCostUsd", () => {
  it("counts 2 calls per sample (retry) plus research", () => {
    const base = 3 * 3 * 3 * 2 * 0.005;
    expect(estimateMaxCostUsd({ reps: 3, samples: 3, personas: 3, research: true })).toBeCloseTo(
      base + 0.015,
      10,
    );
    expect(estimateMaxCostUsd({ reps: 3, samples: 3, personas: 3, research: false })).toBeCloseTo(
      base,
      10,
    );
  });
});

describe("combineSamples / describeEnsemble", () => {
  it("sums usage, takes max latency, picks representative", () => {
    const e = combineSamples("skeptic", [sample(0, 0.42), sample(1, 0.56), sample(2, 0.49)], [], 3);
    expect(e.probability).toBe(0.49);
    expect(e.representativeSample).toBe(2);
    expect(e.reasoning).toBe("r2");
    expect(e.usage.inputTokens).toBe(30);
    expect(e.usage.outputTokens).toBe(15);
    expect(e.usage.costUsd).toBeCloseTo(0.003, 10);
    expect(e.latencyMs).toBe(300);
  });
  it("cost is null if any is unknown", () => {
    const e = combineSamples("skeptic", [sample(0, 0.4), sample(1, 0.5, null)], [], 2);
    expect(e.usage.costUsd).toBeNull();
  });
  it("throws with no samples", () => {
    expect(() => combineSamples("skeptic", [], [], 3)).toThrow();
  });
  it("describes full and partial ensembles", () => {
    const full = combineSamples(
      "skeptic",
      [sample(0, 0.42), sample(1, 0.56), sample(2, 0.49)],
      [],
      3,
    );
    expect(describeEnsemble(full)).toBe("median of 3 (42–56%, sd 6pp)");
    const part = combineSamples("skeptic", [sample(0, 0.42), sample(2, 0.56)], ["x"], 3);
    expect(describeEnsemble(part)).toMatch(/^median of 2 of 3 \(42–56%, sd 7pp\)$/);
  });
  it("1 run", () => {
    expect(describeEnsemble(combineSamples("skeptic", [sample(0, 0.5)], [], 1))).toBe("1 run");
  });
});
