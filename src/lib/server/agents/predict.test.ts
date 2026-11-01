import { describe, expect, it, vi } from "vitest";
import { describeEnsemble } from "./ensemble.ts";
import { PERSONAS, resolveModel } from "./personas.ts";
import type { Question } from "./prediction.ts";
import {
  MAX_TOKENS,
  PredictionError,
  TIMEOUT_MS,
  predict,
  predictEnsemble,
  type CallLog,
  type ChatClient,
} from "./predict.ts";

const question: Question = {
  title: "Will GTA VI release before 2027?",
  resolutionCriteria: "Game is publicly purchasable",
  deadline: "2026-12-31",
};

const API_KEY = "sk-or-test-SECRET-123456";
const env = { OPENROUTER_API_KEY: API_KEY };
const validContent = JSON.stringify({ probability: 0.6, reasoning: "Looks likely." });

function response(content: string | null, opts: { usage?: object; finish?: string } = {}) {
  return {
    choices: [{ message: { content }, finish_reason: opts.finish ?? "stop" }],
    usage: opts.usage,
  };
}

function makeClient(...results: unknown[]) {
  const create = vi.fn();
  for (const r of results) {
    if (r instanceof Error) create.mockRejectedValueOnce(r);
    else create.mockResolvedValueOnce(r);
  }
  const client = { chat: { completions: { create } } } as unknown as ChatClient;
  return { client, create };
}

describe("predict (live, mocked client)", () => {
  it("a. valid response gives one call and a parsed prediction", async () => {
    const { client, create } = makeClient(response(validContent));
    const logger = vi.fn();
    const r = await predict(question, "skeptic", { env, client, logger });

    expect(create).toHaveBeenCalledTimes(1);
    const [body, options] = create.mock.calls[0];
    expect(body.model).toBe(resolveModel(PERSONAS.skeptic, env));
    expect(body.max_tokens).toBe(MAX_TOKENS);
    expect(options.timeout).toBe(TIMEOUT_MS);
    expect(r.probability).toBe(0.6);
    expect(r.reasoning).toBe("Looks likely.");
    expect(r.fake).toBe(false);
    expect(r.personaId).toBe("skeptic");
    expect(r.model).toBe(body.model);
  });

  it("uses the env model override", async () => {
    const { client, create } = makeClient(response(validContent));
    await predict(question, "skeptic", {
      env: { ...env, AGENT_MODEL_SKEPTIC: "vendor/custom" },
      client,
      logger: vi.fn(),
    });
    expect(create.mock.calls[0][0].model).toBe("vendor/custom");
  });

  it("b. invalid then valid retries with corrective message and sums usage", async () => {
    const { client, create } = makeClient(
      response("not json", { usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.001 } }),
      response(validContent, { usage: { prompt_tokens: 150, completion_tokens: 20, cost: 0.002 } }),
    );
    const r = await predict(question, "stats-nerd", { env, client, logger: vi.fn() });

    expect(create).toHaveBeenCalledTimes(2);
    const msgs = create.mock.calls[1][0].messages as { role: string; content: string }[];
    expect(msgs.some((m) => m.role === "assistant" && m.content === "not json")).toBe(true);
    const last = msgs[msgs.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toContain("Your answer was invalid");
    expect(r.usage.inputTokens).toBe(250);
    expect(r.usage.outputTokens).toBe(30);
    expect(r.usage.costUsd).toBeCloseTo(0.003, 10);
  });

  it("c. invalid twice throws PredictionError naming persona and model", async () => {
    const { client, create } = makeClient(response("nope"), response("still nope"));
    const err = await predict(question, "hype-believer", {
      env,
      client,
      logger: vi.fn(),
    }).catch((e) => e);
    expect(create).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(PredictionError);
    expect(err.message).toContain(PERSONAS["hype-believer"].name);
    expect(err.message).toContain(PERSONAS["hype-believer"].defaultModel);
  });

  it("d. rejected create throws PredictionError and logs status error", async () => {
    const { client, create } = makeClient(new Error("boom"));
    const logger = vi.fn();
    const err = await predict(question, "skeptic", { env, client, logger }).catch((e) => e);
    expect(err).toBeInstanceOf(PredictionError);
    expect(err.message).toContain(PERSONAS.skeptic.name);
    expect(err.message).toContain("boom");
    expect(create).toHaveBeenCalledTimes(1);
    expect(logger).toHaveBeenCalledTimes(1);
    expect((logger.mock.calls[0][0] as CallLog).status).toBe("error");
  });

  it("e. logs once per attempt with tokens, latency, cost, and never the API key", async () => {
    const { client } = makeClient(
      response("bad", { usage: { prompt_tokens: 7, completion_tokens: 3, cost: 0.0005 } }),
      response(validContent, { usage: { prompt_tokens: 8, completion_tokens: 4 } }),
    );
    const logger = vi.fn();
    await predict(question, "skeptic", { env, client, logger });

    expect(logger).toHaveBeenCalledTimes(2);
    const [first, second] = logger.mock.calls.map((c) => c[0] as CallLog);
    expect(first).toMatchObject({
      attempt: 1,
      status: "invalid",
      inputTokens: 7,
      outputTokens: 3,
      costUsd: 0.0005,
    });
    expect(second).toMatchObject({
      attempt: 2,
      status: "ok",
      inputTokens: 8,
      outputTokens: 4,
      costUsd: null,
    });
    expect(typeof first.latencyMs).toBe("number");
    expect(typeof second.latencyMs).toBe("number");
    expect(JSON.stringify(logger.mock.calls)).not.toContain(API_KEY);
  });

  it("total cost is null when any attempt lacks cost", async () => {
    const { client } = makeClient(
      response("bad", { usage: { cost: 0.001 } }),
      response(validContent, { usage: {} }),
    );
    const r = await predict(question, "skeptic", { env, client, logger: vi.fn() });
    expect(r.usage.costUsd).toBeNull();
  });

  it.each([
    ["AGENTS_FAKE=1", { AGENTS_FAKE: "1", OPENROUTER_API_KEY: API_KEY }],
    ["no key", {}],
    ["blank key", { OPENROUTER_API_KEY: "  " }],
  ])("f. fake mode (%s) never calls the client", async (_n, fakeEnv) => {
    const create = vi.fn().mockRejectedValue(new Error("must not be called"));
    const client = { chat: { completions: { create } } } as unknown as ChatClient;
    const logger = vi.fn();
    const r = await predict(question, "skeptic", { env: fakeEnv, client, logger });
    expect(create).not.toHaveBeenCalled();
    expect(r.fake).toBe(true);
    expect(r.model).toBe("fake");
    expect(r.reasoning.startsWith("[FAKE]")).toBe(true);
  });

  it("g. live mode without a client throws PredictionError", async () => {
    await expect(predict(question, "skeptic", { env, logger: vi.fn() })).rejects.toBeInstanceOf(
      PredictionError,
    );
  });

  it("h. empty content with finish_reason length is invalid and retried", async () => {
    const { client, create } = makeClient(
      response("", { finish: "length" }),
      response(validContent),
    );
    const logger = vi.fn();
    const r = await predict(question, "skeptic", { env, client, logger });
    expect(create).toHaveBeenCalledTimes(2);
    expect(r.probability).toBe(0.6);
    const first = logger.mock.calls[0][0] as CallLog;
    expect(first.status).toBe("invalid");
    expect(first.finishReason).toBe("length");
  });

  it("h2. null content is also retried, and empty choices do not crash", async () => {
    const { client, create } = makeClient({ choices: [], usage: undefined }, response(null));
    const err = await predict(question, "skeptic", { env, client, logger: vi.fn() }).catch(
      (e) => e,
    );
    expect(create).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(PredictionError);
  });
});

describe("predictEnsemble (mocked client)", () => {
  const usage = (cost?: number) => ({
    prompt_tokens: 10,
    completion_tokens: 5,
    ...(cost === undefined ? {} : { cost }),
  });
  const content = (p: number, reasoning = `r${p}`) => JSON.stringify({ probability: p, reasoning });
  const ok = (p: number, cost?: number) => response(content(p), { usage: usage(cost) });

  it("N=3: three identical calls, caps, logs, summed usage, representative", async () => {
    const { client, create } = makeClient(ok(0.42, 0.001), ok(0.56, 0.002), ok(0.49, 0.003));
    const logger = vi.fn();
    const r = await predictEnsemble(question, "skeptic", {
      env,
      client,
      logger,
      samples: 3,
      evidence: "same dossier",
    });
    expect(create).toHaveBeenCalledTimes(3);
    const calls = create.mock.calls;
    for (const [body, options] of calls) {
      expect(body.max_tokens).toBe(MAX_TOKENS);
      expect(options.timeout).toBe(TIMEOUT_MS);
      expect(body.messages).toEqual(calls[0][0].messages);
      expect(JSON.stringify(body.messages)).toContain("same dossier");
    }
    const samples = logger.mock.calls.map((c) => (c[0] as CallLog).sample).sort();
    expect(samples).toEqual([0, 1, 2]);
    expect(r.probability).toBe(0.49);
    expect(r.usage.inputTokens).toBe(30);
    expect(r.usage.outputTokens).toBe(15);
    expect(r.usage.costUsd).toBeCloseTo(0.006, 10);
    expect(r.latencyMs).toBe(Math.max(...r.samples.map((s) => s.latencyMs)));
    expect(r.samples.map((s) => s.sampleIndex)).toEqual([0, 1, 2]);
    expect(r.samples.map((s) => s.sampleIndex)).toContain(r.representativeSample);
    expect(r.reasoning).toBe(r.samples[r.representativeSample].reasoning);
    expect(r.reasoning).toBe("r0.49");
    expect(r.fake).toBe(false);
  });

  it("cost is null if any sample cost unknown", async () => {
    const { client } = makeClient(ok(0.4, 0.001), ok(0.5), ok(0.6, 0.001));
    const r = await predictEnsemble(question, "skeptic", {
      env,
      client,
      logger: vi.fn(),
      samples: 3,
    });
    expect(r.usage.costUsd).toBeNull();
  });

  it("one sample erroring: median of the 2 good ones", async () => {
    const { client } = makeClient(ok(0.4), new Error("boom"), ok(0.6));
    const r = await predictEnsemble(question, "skeptic", {
      env,
      client,
      logger: vi.fn(),
      samples: 3,
    });
    expect(r.samples).toHaveLength(2);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]).toContain("boom");
    expect(r.probability).toBeCloseTo(0.5, 10);
    expect(describeEnsemble(r)).toContain("median of 2 of 3");
  });

  it("one sample invalid twice is tolerated", async () => {
    // Calls go out as samples 0,1,2 first attempts; only sample 1 retries (call 4).
    const { client, create } = makeClient(ok(0.4), response("bad"), ok(0.6), response("bad again"));
    const r = await predictEnsemble(question, "skeptic", {
      env,
      client,
      logger: vi.fn(),
      samples: 3,
    });
    expect(create).toHaveBeenCalledTimes(4);
    expect(r.samples).toHaveLength(2);
    expect(r.failures).toHaveLength(1);
    expect(r.probability).toBeCloseTo(0.5, 10);
  });

  it("two of three failing throws PredictionError mentioning '1 of 3'", async () => {
    const { client } = makeClient(ok(0.4), new Error("a"), new Error("b"));
    const err = await predictEnsemble(question, "skeptic", {
      env,
      client,
      logger: vi.fn(),
      samples: 3,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(PredictionError);
    expect(err.message).toContain("1 of 3");
  });

  it("N=1 matches predict() and describes as 1 run", async () => {
    const a = makeClient(ok(0.7, 0.001));
    const b = makeClient(ok(0.7, 0.001));
    const single = await predict(question, "skeptic", { env, client: a.client, logger: vi.fn() });
    const ens = await predictEnsemble(question, "skeptic", {
      env,
      client: b.client,
      logger: vi.fn(),
      samples: 1,
    });
    expect(b.create).toHaveBeenCalledTimes(1);
    expect(ens.probability).toBe(single.probability);
    expect(ens.reasoning).toBe(single.reasoning);
    expect(ens.model).toBe(single.model);
    expect(describeEnsemble(ens)).toBe("1 run");
  });

  it("fake mode makes no client calls and returns fake: true", async () => {
    const create = vi.fn().mockRejectedValue(new Error("must not be called"));
    const client = { chat: { completions: { create } } } as unknown as ChatClient;
    const r = await predictEnsemble(question, "skeptic", {
      env: { AGENTS_FAKE: "1", OPENROUTER_API_KEY: API_KEY },
      client,
      logger: vi.fn(),
      samples: 3,
    });
    expect(create).not.toHaveBeenCalled();
    expect(r.fake).toBe(true);
    expect(r.samples).toHaveLength(3);
  });
});
