import { describe, expect, it } from "vitest";
import { aggregateRecord, brierScore, headToHead, pointsFor, TIE_EPSILON } from "./scoring";

const INVALID: [string, unknown][] = [
  ["NaN", NaN],
  ["-0.01", -0.01],
  ["1.01", 1.01],
  ["Infinity", Infinity],
  ["-Infinity", -Infinity],
  ['"0.5" string', "0.5"],
];

describe("brierScore", () => {
  it("scores a confident correct and wrong call", () => {
    expect(brierScore(0.7, true)).toBeCloseTo(0.09, 10);
    expect(brierScore(0.7, false)).toBeCloseTo(0.49, 10);
  });

  it("scores 0.25 for a coin flip either way", () => {
    expect(brierScore(0.5, true)).toBe(0.25);
    expect(brierScore(0.5, false)).toBe(0.25);
  });

  it("allows the boundaries 0 and 1", () => {
    expect(brierScore(1, true)).toBe(0);
    expect(brierScore(0, false)).toBe(0);
    expect(brierScore(1, false)).toBe(1);
    expect(brierScore(0, true)).toBe(1);
  });
});

describe("pointsFor", () => {
  it("matches the documented examples", () => {
    expect(pointsFor(1, true)).toBe(100);
    expect(pointsFor(0.5, true)).toBe(0);
    expect(pointsFor(0.5, false)).toBe(0);
    expect(pointsFor(0.7, true)).toBe(64);
    expect(pointsFor(0.7, false)).toBe(-96);
    expect(pointsFor(0, true)).toBe(-300);
  });

  it("never returns -0", () => {
    // 0.5 gives exactly 0; values near 0.5 round a tiny negative to -0 without normalisation.
    for (const p of [0.5, 0.501, 0.499, 0.5004, 0.4996, 0.55, 0.45]) {
      for (const outcome of [true, false]) {
        expect(Object.is(pointsFor(p, outcome), -0)).toBe(false);
      }
    }
    expect(Object.is(pointsFor(0.5, true), 0)).toBe(true);
  });

  it("is symmetric: YES at p equals NO at 1 - p", () => {
    for (const p of [0, 0.1, 0.25, 0.5, 0.7, 0.9, 1]) {
      expect(pointsFor(p, true)).toBe(pointsFor(1 - p, false));
    }
  });
});

describe("headToHead", () => {
  it("lower Brier wins", () => {
    expect(headToHead(0.8, 0.6, true)).toBe("win");
    expect(headToHead(0.6, 0.8, true)).toBe("loss");
    expect(headToHead(0.2, 0.4, false)).toBe("win");
  });

  it("ties on equal probabilities", () => {
    expect(headToHead(0.3, 0.3, true)).toBe("tie");
    expect(headToHead(0.3, 0.3, false)).toBe("tie");
  });

  it("absorbs float noise as a tie", () => {
    expect(headToHead(0.1 + 0.2, 0.3, true)).toBe("tie");
  });

  it("is a loss when further from the outcome", () => {
    expect(headToHead(0.4, 0.6, true)).toBe("loss");
  });
});

describe("aggregateRecord", () => {
  it("returns an empty record for no items", () => {
    expect(aggregateRecord([])).toEqual({
      questions: 0,
      totalPoints: 0,
      averageBrier: null,
      vs: {},
    });
  });

  it("aggregates a 3-question fixture against 2 agents", () => {
    /*
     * Q1: outcome YES, player 0.8, A 0.6, B 0.9
     *   player Brier (0.8-1)^2 = 0.04 -> points round(100*(1-0.16)) = 84
     *   A Brier 0.16 -> player wins; B Brier 0.01 -> player loses
     * Q2: outcome NO, player 0.3, A 0.3 (B skipped)
     *   player Brier 0.09 -> points round(100*(1-0.36)) = 64
     *   A equal -> tie; B not counted for this question
     * Q3: outcome YES, player 0.5, A 0.7, B 0.5
     *   player Brier 0.25 -> points 0
     *   A Brier 0.09 -> player loses; B Brier 0.25 -> tie
     *
     * totalPoints = 84 + 64 + 0 = 148
     * averageBrier = (0.04 + 0.09 + 0.25) / 3 = 0.38 / 3
     * A: 1 win, 1 loss, 1 tie.  B: 0 wins, 1 loss, 1 tie (only 2 questions).
     */
    const record = aggregateRecord([
      { questionId: "q1", outcome: true, probability: 0.8, opponents: { A: 0.6, B: 0.9 } },
      { questionId: "q2", outcome: false, probability: 0.3, opponents: { A: 0.3 } },
      { questionId: "q3", outcome: true, probability: 0.5, opponents: { A: 0.7, B: 0.5 } },
    ]);

    expect(record.questions).toBe(3);
    expect(record.totalPoints).toBe(148);
    expect(record.averageBrier).toBeCloseTo(0.38 / 3, 10);
    expect(record.vs).toEqual({
      A: { wins: 1, losses: 1, ties: 1 },
      B: { wins: 0, losses: 1, ties: 1 },
    });
    const b = record.vs.B;
    expect(b.wins + b.losses + b.ties).toBe(2);
  });

  it("handles a question with no opponents", () => {
    const record = aggregateRecord([
      { questionId: "q1", outcome: true, probability: 1, opponents: {} },
    ]);
    expect(record).toEqual({ questions: 1, totalPoints: 100, averageBrier: 0, vs: {} });
  });

  it("names the question and opponent for an invalid opponent probability", () => {
    expect(() =>
      aggregateRecord([
        { questionId: "q-bad", outcome: true, probability: 0.5, opponents: { "agent-x": 1.5 } },
      ]),
    ).toThrow(/agent-x.*q-bad|q-bad.*agent-x/);
    expect(() =>
      aggregateRecord([
        { questionId: "q-bad", outcome: true, probability: 0.5, opponents: { "agent-x": NaN } },
      ]),
    ).toThrow(/between 0 and 1/);
  });

  it("throws on a duplicate question id", () => {
    expect(() =>
      aggregateRecord([
        { questionId: "dup", outcome: true, probability: 0.5, opponents: {} },
        { questionId: "dup", outcome: false, probability: 0.5, opponents: {} },
      ]),
    ).toThrow(/dup/);
  });
});

describe("probability validation", () => {
  describe.each(INVALID)("%s", (_label, bad) => {
    it("brierScore throws", () => {
      expect(() => brierScore(bad as number, true)).toThrow(/between 0 and 1/);
    });
    it("pointsFor throws", () => {
      expect(() => pointsFor(bad as number, true)).toThrow(/between 0 and 1/);
    });
    it("headToHead throws for either side", () => {
      expect(() => headToHead(bad as number, 0.5, true)).toThrow(/between 0 and 1/);
      expect(() => headToHead(0.5, bad as number, true)).toThrow(/between 0 and 1/);
    });
    it("aggregateRecord throws for the player and for an opponent", () => {
      expect(() =>
        aggregateRecord([
          { questionId: "q1", outcome: true, probability: bad as number, opponents: {} },
        ]),
      ).toThrow(/between 0 and 1/);
      expect(() =>
        aggregateRecord([
          { questionId: "q1", outcome: true, probability: 0.5, opponents: { A: bad as number } },
        ]),
      ).toThrow(/between 0 and 1/);
    });
  });

  it("accepts the boundaries 0 and 1 everywhere", () => {
    for (const p of [0, 1]) {
      expect(() => brierScore(p, true)).not.toThrow();
      expect(() => pointsFor(p, false)).not.toThrow();
      expect(() => headToHead(p, 1 - p, true)).not.toThrow();
      expect(() =>
        aggregateRecord([{ questionId: "q", outcome: true, probability: p, opponents: { A: p } }]),
      ).not.toThrow();
    }
  });
});

describe("review regressions", () => {
  it("keeps opponents whose ids collide with Object.prototype members", () => {
    const record = aggregateRecord([
      {
        questionId: "q1",
        outcome: true,
        probability: 0.9,
        opponents: { constructor: 0.2, toString: 0.95 },
      },
    ]);
    expect(record.vs.constructor).toEqual({ wins: 1, losses: 0, ties: 0 });
    expect(record.vs.toString).toEqual({ wins: 0, losses: 1, ties: 0 });
  });

  it("stores a __proto__ opponent as data without polluting Object.prototype", () => {
    const opponents = JSON.parse('{"__proto__": 0.2}') as Record<string, number>;
    const record = aggregateRecord([
      { questionId: "q1", outcome: true, probability: 0.9, opponents },
    ]);
    expect(Object.hasOwn(record.vs, "__proto__")).toBe(true);
    expect(record.vs["__proto__"]).toEqual({ wins: 1, losses: 0, ties: 0 });
    expect(({} as Record<string, unknown>).wins).toBeUndefined();
  });

  it("rejects a non-boolean outcome everywhere", () => {
    const bad = "yes" as unknown as boolean;
    expect(() => brierScore(0.5, bad)).toThrow(/must be a boolean/);
    expect(() => pointsFor(0.5, bad)).toThrow(/must be a boolean/);
    expect(() => headToHead(0.5, 0.4, bad)).toThrow(/must be a boolean/);
  });

  it("names the question when an aggregate has a bad outcome or opponents", () => {
    expect(() =>
      aggregateRecord([
        { questionId: "q9", outcome: "yes" as unknown as boolean, probability: 0.5, opponents: {} },
      ]),
    ).toThrow(/question q9/);
    expect(() =>
      aggregateRecord([
        {
          questionId: "q8",
          outcome: true,
          probability: 0.5,
          opponents: null as unknown as Record<string, number>,
        },
      ]),
    ).toThrow(/question q8/);
  });

  it("treats Brier differences under TIE_EPSILON as a tie and larger ones as a result", () => {
    // Outcome NO: Brier = p^2. p = 0.5 vs p + d gives a Brier difference of about d (2*0.5*d).
    expect(headToHead(0.5, 0.5 + TIE_EPSILON / 10, false)).toBe("tie");
    expect(headToHead(0.5, 0.5 + TIE_EPSILON * 10, false)).toBe("win");
  });
});
