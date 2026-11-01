"use client";

import { consensus, versusAi, type DeckQuestion } from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { AgentForecastRow, ForecastRow, YouAvatar } from "../AgentForecast.tsx";
import { QuestionCard } from "../QuestionCard.tsx";
import { Button, Card, Pill } from "../ui.tsx";
import { SpreadLine } from "./SpreadLine.tsx";

/** After locking: you against the three AIs, their reasons and sources. */
export function RevealStage({
  question,
  player,
  onScore,
  onUnlock,
  onNext,
  nextLabel,
}: {
  question: DeckQuestion;
  player: number;
  onScore: () => void;
  onUnlock: () => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const ai = consensus(question);
  return (
    <div className="flex flex-col gap-4">
      <QuestionCard question={question} />

      <Card className="flex animate-rise flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-lg font-extrabold">You vs the AIs</h3>
          {ai !== null && <Pill tone="sun">AI avg {toPercent(ai)}%</Pill>}
        </div>

        <SpreadLine question={question} player={player} aiAverage={ai} />

        <ul className="flex flex-col gap-4">
          <ForecastRow
            avatar={<YouAvatar />}
            barClass="bg-sun"
            name="You"
            note="locked"
            percent={toPercent(player)}
            delayMs={0}
            highlight
          />
          {question.agents.map((a, i) =>
            "error" in a ? (
              <AgentForecastRow
                key={a.personaId}
                personaId={a.personaId}
                name={a.name}
                percent={null}
                delayMs={150 * (i + 1)}
              >
                <p className="text-sm text-muted">{a.error}</p>
              </AgentForecastRow>
            ) : (
              <AgentForecastRow
                key={a.personaId}
                personaId={a.personaId}
                name={a.name}
                note={a.model}
                percent={toPercent(a.probability)}
                delayMs={150 * (i + 1)}
              >
                <details className="group text-sm text-muted">
                  <summary className="cursor-pointer list-none text-xs font-bold text-muted hover:text-ink">
                    <span className="group-open:hidden">Why? ›</span>
                    <span className="hidden group-open:inline">Hide reasoning</span>
                    {a.runs && (
                      <span className="ml-2 font-semibold">
                        · middle of {a.runs.count} runs, {toPercent(a.runs.min)}–
                        {toPercent(a.runs.max)}%
                      </span>
                    )}
                  </summary>
                  <p className="mt-2 leading-normal">{a.reasoning}</p>
                </details>
              </AgentForecastRow>
            ),
          )}
        </ul>

        {ai !== null && (
          <p
            className="animate-rise font-display text-lg leading-tight font-extrabold text-sun"
            style={{ animationDelay: "700ms" }}
          >
            You&apos;re {versusAi(player, ai)}
          </p>
        )}
      </Card>

      <Sources question={question} />

      <div className="flex flex-col gap-3 pt-2">
        <Button variant="primary" onClick={onScore}>
          See what you&apos;d score
        </Button>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={onUnlock}>Change it</Button>
          <Button onClick={onNext}>{nextLabel}</Button>
        </div>
      </div>
    </div>
  );
}

function Sources({ question }: { question: DeckQuestion }) {
  if (question.sourcesHidden) {
    return (
      <p className="px-2 text-xs text-muted">
        The AIs used web research, but its sources could not be verified, so they are not shown.
      </p>
    );
  }
  if (question.sources.length === 0) return null;
  return (
    <div className="rounded-card bg-card">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-[18px]">
          <span className="font-display font-extrabold">What the AIs read</span>
          <span className="text-xs font-bold text-muted">
            {question.sources.length} sources{" "}
            <span className="inline-block transition-transform group-open:rotate-90">›</span>
          </span>
        </summary>
        <ul className="flex flex-col gap-3 px-[18px] pb-[18px]">
          {question.sources.map((s, i) => (
            <li key={`${i}-${s.url}`} className="flex flex-col gap-1 border-t border-line pt-3">
              <p className="text-sm leading-normal">{s.text}</p>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="truncate text-xs font-semibold text-sun hover:text-sun-soft"
              >
                {s.domain}
                <span className="font-medium text-muted"> · {s.date ?? "no date"}</span>
              </a>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
