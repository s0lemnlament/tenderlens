"use client";

import type { CSSProperties } from "react";
import { confidenceWord, type DeckQuestion } from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { AgentAvatar } from "../AgentForecast.tsx";
import { QuestionCard } from "../QuestionCard.tsx";
import { Button } from "../ui.tsx";

/** Before locking: the question, the big number and the slider. AI numbers stay hidden. */
export function AnswerStage({
  question,
  p,
  onChange,
  onLock,
}: {
  question: DeckQuestion;
  p: number;
  onChange: (p: number) => void;
  onLock: () => void;
}) {
  const percent = toPercent(p);
  const sliderId = `forecast-${question.id}`;
  return (
    <div className="flex animate-rise flex-col gap-6">
      <QuestionCard question={question} />

      <section className="flex flex-col items-center gap-2">
        <label htmlFor={sliderId} className="text-[13px] font-semibold text-muted">
          How likely is YES?
        </label>
        <output
          htmlFor={sliderId}
          className="font-display text-[88px] leading-[0.9] font-extrabold text-sun tabular-nums"
        >
          {percent}%
        </output>
        <span className="text-sm font-bold text-ink">{confidenceWord(p)}</span>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={100}
          step={1}
          value={percent}
          onChange={(e) => onChange(Number(e.target.value) / 100)}
          className="slider mt-2"
          style={{ "--fill": `${percent}%` } as CSSProperties}
        />
        <div className="flex w-full justify-between text-xs font-bold text-muted">
          <span>Nope</span>
          <span>Coin flip</span>
          <span>Sure thing</span>
        </div>
      </section>

      <div className="flex flex-col gap-3">
        <Button variant="primary" onClick={onLock}>
          Lock it in
        </Button>
        <div className="flex items-center justify-center gap-3">
          <div className="flex -space-x-2" aria-hidden="true">
            {question.agents.map((a, i) => (
              <span
                key={a.personaId}
                className="animate-wiggle rounded-avatar ring-4 ring-night"
                style={{ animationDelay: `${i * 300}ms` }}
              >
                <AgentAvatar personaId={a.personaId} />
              </span>
            ))}
          </div>
          <p className="text-[13px] text-muted">
            {question.agents.length} AIs already answered.
            <br />
            See them after you lock in.
          </p>
        </div>
      </div>
    </div>
  );
}
