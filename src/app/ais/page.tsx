import type { Metadata } from "next";
import { AgentAvatar } from "../../components/AgentForecast.tsx";
import { AGENT_STYLE } from "../../components/agent-style.ts";
import { AppHeader, Card } from "../../components/ui.tsx";
import { DEFAULT_SAMPLES } from "../../lib/server/agents/ensemble.ts";
import {
  PERSONA_IDS,
  PERSONAS,
  RESEARCHER,
  resolveModel,
} from "../../lib/server/agents/personas.ts";
import { labOf } from "../../lib/format.ts";

export const metadata: Metadata = { title: "The AIs — Outpredict" };

const STEPS = [
  {
    title: "One researcher digs in",
    body: "searches the web once per question and keeps only dated facts with real links.",
  },
  {
    title: "Three forecasters read the same file",
    body: "different labs, different personalities, same evidence.",
  },
  {
    title: `Each answers ${DEFAULT_SAMPLES} times`,
    body: "and we show the middle answer, so one lucky run can't swing it.",
  },
  {
    title: "You lock in first",
    body: "their numbers stay hidden until you commit, so they can't sway you.",
  },
];

export default function TheAis() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-[18px] pt-5 pb-32 sm:pt-8">
      <AppHeader />

      <section className="flex animate-rise flex-col gap-2">
        <h1 className="font-display text-[40px] leading-[1.02] font-extrabold tracking-tight">
          Meet your <span className="text-sun">rivals</span>
        </h1>
        <p className="text-[15px] leading-normal text-muted">
          Three AI forecasters from three labs. Each one has a style. Learn it, then beat it.
        </p>
      </section>

      <ul className="flex flex-col gap-3">
        {PERSONA_IDS.map((id, i) => {
          const persona = PERSONAS[id];
          const style = AGENT_STYLE[id];
          const model = resolveModel(persona, process.env);
          return (
            <li key={id} className="animate-rise" style={{ animationDelay: `${100 + i * 100}ms` }}>
              <Card className="flex flex-col gap-4">
                <div className="flex items-center gap-4">
                  <AgentAvatar personaId={id} size="lg" />
                  <div className="flex min-w-0 flex-col">
                    <h2 className="font-display text-2xl font-extrabold">{persona.name}</h2>
                    <span className="truncate text-xs font-semibold text-muted">
                      {labOf(model)} · {model}
                    </span>
                  </div>
                </div>
                <p className={`font-display text-lg leading-snug font-extrabold ${style.text}`}>
                  {style.tagline}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {style.traits.map((t) => (
                    <li
                      key={t}
                      className="rounded-full bg-raised px-3 py-1.5 text-xs font-semibold text-muted"
                    >
                      {t}
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          );
        })}
      </ul>

      <Card className="flex flex-col gap-4">
        <h2 className="font-display text-xl font-extrabold">How a forecast is made</h2>
        <ol className="flex flex-col gap-4">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex size-8 flex-none items-center justify-center rounded-xl bg-sun font-display font-extrabold text-night">
                {i + 1}
              </span>
              <p className="text-sm leading-normal text-muted">
                <span className="font-bold text-ink">{step.title}</span> — {step.body}
              </p>
            </li>
          ))}
        </ol>
        <p className="border-t border-line pt-3 text-xs text-muted">
          Researcher: {labOf(resolveModel(RESEARCHER, process.env))} ·{" "}
          {resolveModel(RESEARCHER, process.env)}
        </p>
      </Card>
    </main>
  );
}
