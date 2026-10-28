import { afterEach, describe, expect, it, vi } from "vitest";
import { renderDossier } from "./dossier.ts";
import { RESEARCHER, resolveModel } from "./personas.ts";
import { consoleLogger, type CallLog, type ChatClient } from "./predict.ts";
import type { Question } from "./prediction.ts";
import {
  RESEARCH_MAX_TOKENS,
  RESEARCH_TIMEOUT_MS,
  ResearchError,
  WEB_SEARCH,
  research,
} from "./research.ts";

const question: Question = {
  title: "Will GTA VI release before 2027?",
  resolutionCriteria: "Game is publicly purchasable",
  deadline: "2026-12-31",
};

const API_KEY = "sk-or-test-SECRET-123456";
const env = { OPENROUTER_API_KEY: API_KEY };

const U1 = "https://example.com/one";
const U2 = "https://example.com/two";
const dossierJson = (urls: string[]) =>
  JSON.stringify({
    summary: "Where things stand.",
    facts: urls.map((url, i) => ({ text: `Fact ${i}`, url, date: i ? null : "2026-09-01" })),
  });

function response(content: string | null, opts: { usage?: object; cited?: string[] } = {}) {
  return {
    choices: [
      {
        message: {
          content,
          annotations: (opts.cited ?? []).map((url) => ({
            type: "url_citation",
            url_citation: { url, title: "t" },
          })),
        },
        finish_reason: "stop",
      },
    ],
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

describe("research (live, mocked client)", () => {
  it("builds the request body and options", async () => {
    const { client, create } = makeClient(response(dossierJson([U1, U2]), { cited: [U1, U2] }));
    await research(question, { env, client, logger: vi.fn() });
    const [body, options] = create.mock.calls[0];
    expect(body.model).toBe(RESEARCHER.defaultModel);
    expect(body.max_tokens).toBe(RESEARCH_MAX_TOKENS);
    expect(body.tools[0].type).toBe("openrouter:web_search");
    expect(body.tools[0].parameters).toEqual({
      engine: WEB_SEARCH.engine,
      max_results: WEB_SEARCH.maxResults,
      max_total_results: WEB_SEARCH.maxTotalResults,
      max_uses: WEB_SEARCH.maxUses,
    });
    expect(body.max_tool_calls).toBe(WEB_SEARCH.maxToolCalls);
    expect(options.timeout).toBe(RESEARCH_TIMEOUT_MS);
  });

  it("AGENT_MODEL_RESEARCHER overrides the model", async () => {
    const { client, create } = makeClient(response(dossierJson([U1]), { cited: [U1] }));
    const e = { ...env, AGENT_MODEL_RESEARCHER: "vendor/custom" };
    await research(question, { env: e, client, logger: vi.fn() });
    expect(create.mock.calls[0][0].model).toBe("vendor/custom");
    expect(resolveModel(RESEARCHER, e)).toBe("vendor/custom");
  });

  it("valid cited response gives one verified call with evidence and searches", async () => {
    const { client, create } = makeClient(
      response(dossierJson([U1, U2]), {
        cited: [U1, U2],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 50,
          cost: 0.01,
          server_tool_use: { web_search_requests: 2 },
        },
      }),
    );
    const r = await research(question, { env, client, logger: vi.fn() });
    expect(create).toHaveBeenCalledTimes(1);
    expect(r.citationsVerified).toBe(true);
    expect(r.droppedFacts).toBe(0);
    expect(r.fake).toBe(false);
    expect(r.evidence).toBe(renderDossier(r.dossier));
    expect(r.searches).toBe(2);
    expect(r.usage.inputTokens).toBe(100);
  });

  it("drops a fact whose URL is not cited", async () => {
    const { client, create } = makeClient(response(dossierJson([U1, U2]), { cited: [U1] }));
    const r = await research(question, { env, client, logger: vi.fn() });
    expect(create).toHaveBeenCalledTimes(1);
    expect(r.droppedFacts).toBe(1);
    expect(r.dossier.facts.map((f) => f.url)).toEqual([U1]);
  });

  it("clears a fact date stamped with today, keeps older ones", async () => {
    const content = JSON.stringify({
      summary: "Where things stand.",
      facts: [
        { text: "Old", url: U1, date: "2026-09-01" },
        { text: "Stamped", url: U2, date: "2026-10-28" },
      ],
    });
    const { client } = makeClient(response(content, { cited: [U1, U2] }));
    const now = new Date("2026-10-28T12:00:00Z");
    const r = await research(question, { env, client, logger: vi.fn(), now });
    expect(r.clearedDates).toBe(1);
    expect(r.dossier.facts.map((f) => f.date)).toEqual(["2026-09-01", null]);
    expect(r.evidence).toContain("[date unknown] Stamped");
  });

  it("all fact URLs uncited is invalid and retried", async () => {
    const { client, create } = makeClient(
      response(dossierJson(["https://made.up/x"]), { cited: [U1] }),
      response(dossierJson([U1]), { cited: [U1] }),
    );
    const logger = vi.fn();
    const r = await research(question, { env, client, logger });
    expect(create).toHaveBeenCalledTimes(2);
    expect(logger.mock.calls[0][0].status).toBe("invalid");
    expect(r.dossier.facts[0].url).toBe(U1);
  });

  it("invalid then valid: second call has no tools, corrective messages, summed usage, reused citations", async () => {
    const { client, create } = makeClient(
      response("not json", {
        cited: [U1],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 10,
          cost: 0.001,
          server_tool_use: { web_search_requests: 2 },
        },
      }),
      response(dossierJson([U1]), {
        usage: { prompt_tokens: 150, completion_tokens: 20, cost: 0.002 },
      }),
    );
    const r = await research(question, { env, client, logger: vi.fn() });
    expect(create).toHaveBeenCalledTimes(2);
    const [body2] = create.mock.calls[1];
    expect(body2.tools).toBeUndefined();
    expect(body2.max_tool_calls).toBeUndefined();
    expect(body2.max_tokens).toBe(RESEARCH_MAX_TOKENS);
    const msgs = body2.messages as { role: string; content: string }[];
    expect(msgs.some((m) => m.role === "assistant" && m.content === "not json")).toBe(true);
    expect(msgs[msgs.length - 1].role).toBe("user");
    expect(msgs[msgs.length - 1].content).toContain("Your answer was invalid");
    expect(r.usage.inputTokens).toBe(250);
    expect(r.usage.outputTokens).toBe(30);
    expect(r.usage.costUsd).toBeCloseTo(0.003, 10);
    expect(r.citationsVerified).toBe(true);
    expect(r.searches).toBe(2);
  });

  it("invalid twice throws ResearchError naming the model", async () => {
    const { client, create } = makeClient(response("nope"), response("still nope"));
    const err = await research(question, { env, client, logger: vi.fn() }).catch((e) => e);
    expect(create).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(ResearchError);
    expect(err.message).toContain(RESEARCHER.defaultModel);
  });

  it("a rejected create gives ResearchError and an error log", async () => {
    const { client } = makeClient(new Error("boom"));
    const logger = vi.fn();
    const err = await research(question, { env, client, logger }).catch((e) => e);
    expect(err).toBeInstanceOf(ResearchError);
    expect(err.message).toContain(RESEARCHER.defaultModel);
    expect(logger).toHaveBeenCalledTimes(1);
    expect(logger.mock.calls[0][0]).toMatchObject({ status: "error", persona: "researcher" });
  });

  it("logs once per attempt with tokens, latency, cost, searches and no secrets", async () => {
    const { client } = makeClient(
      response("bad", { usage: { prompt_tokens: 10, completion_tokens: 5 } }),
      response(dossierJson([U1]), {
        cited: [U1],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 6,
          cost: 0.5,
          server_tool_use: { web_search_requests: 3 },
        },
      }),
    );
    const logs: CallLog[] = [];
    await research(question, { env, client, logger: (l) => logs.push(l) });
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.persona === "researcher")).toBe(true);
    expect(logs[0]).toMatchObject({ attempt: 1, inputTokens: 10, outputTokens: 5, costUsd: null });
    expect(logs[0].searches).toBeUndefined();
    expect(logs[1]).toMatchObject({ attempt: 2, costUsd: 0.5, searches: 3, status: "ok" });
    expect(typeof logs[1].latencyMs).toBe("number");
    expect(JSON.stringify(logs)).not.toContain(API_KEY);
  });

  it("uses an injected backend instead of the client", async () => {
    const backend = vi.fn().mockResolvedValue(response(dossierJson([U1]), { cited: [U1] }));
    const r = await research(question, { env, backend, logger: vi.fn() });
    expect(backend).toHaveBeenCalledWith(expect.objectContaining({ withSearch: true }));
    expect(r.fake).toBe(false);
  });
});

describe("research modes", () => {
  it.each([
    ["AGENTS_FAKE=1", { OPENROUTER_API_KEY: API_KEY, AGENTS_FAKE: "1" }],
    ["no key", {}],
    ["blank key", { OPENROUTER_API_KEY: "   " }],
  ])("fake mode (%s) never calls create", async (_n, e) => {
    const { client, create } = makeClient();
    const r = await research(question, { env: e, client, logger: vi.fn() });
    expect(create).not.toHaveBeenCalled();
    expect(r.fake).toBe(true);
    expect(r.dossier.facts.length).toBeGreaterThanOrEqual(2);
    expect(r.evidence).toBe(renderDossier(r.dossier));
  });

  it("live mode with neither client nor backend throws ResearchError", async () => {
    await expect(research(question, { env, logger: vi.fn() })).rejects.toBeInstanceOf(
      ResearchError,
    );
  });
});

describe("consoleLogger searches", () => {
  afterEach(() => vi.restoreAllMocks());
  const base: CallLog = {
    persona: "researcher",
    model: "m",
    attempt: 1,
    status: "ok",
    latencyMs: 5,
    inputTokens: 1,
    outputTokens: 2,
    costUsd: null,
  };
  it("prints searches=N only when defined", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    consoleLogger({ ...base, searches: 3 });
    consoleLogger({ ...base });
    consoleLogger({ ...base, searches: 0 });
    expect(spy.mock.calls[0][0]).toContain("searches=3");
    expect(spy.mock.calls[1][0]).not.toContain("searches=");
    expect(spy.mock.calls[2][0]).toContain("searches=0");
  });
});
