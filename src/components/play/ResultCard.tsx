"use client";

import { useState } from "react";
import type { PersonaId } from "../../lib/server/agents/personas.ts";
import {
  consensus,
  showdown,
  showdownHeadline,
  signedPoints,
  type DeckQuestion,
} from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { AgentAvatar, YouAvatar } from "../AgentForecast.tsx";
import { Button } from "../ui.tsx";
import { shareText, type ShareResult } from "./share.ts";

/**
 * The result screen from the canvas: who scored what. Questions are not resolved yet,
 * so the player flips YES/NO to preview; once outcomes exist, pass the real one.
 */
export function ResultCard({
  question,
  player,
  outcome,
  onOutcome,
  onBack,
  onNext,
  nextLabel,
}: {
  question: DeckQuestion;
  player: number;
  outcome: boolean;
  onOutcome?: (outcome: boolean) => void;
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const s = showdown(question, player, outcome);
  const total = s.wins + s.ties + s.losses;
  const perfect = total > 0 && s.wins === total;
  const [shared, setShared] = useState<ShareResult | null>(null);

  async function brag() {
    const ai = consensus(question);
    const aiText = ai === null ? "" : ` The AIs said ${toPercent(ai)}%.`;
    setShared(
      await shareText(
        `I said ${toPercent(player)}% on "${question.title}"${aiText} Can you out-predict the AI?`,
      ),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {onOutcome && (
        <div className="flex flex-col gap-2">
          <p className="text-center text-xs font-semibold text-muted">
            Not resolved yet. Preview your score if it resolves…
          </p>
          <div className="grid grid-cols-2 gap-1 rounded-tile bg-card p-1" role="group">
            {[true, false].map((o) => (
              <button
                key={String(o)}
                type="button"
                aria-pressed={outcome === o}
                onClick={() => onOutcome(o)}
                className={`h-11 cursor-pointer rounded-xl font-display font-extrabold transition-colors ${
                  outcome === o ? "bg-ink text-night" : "text-muted hover:text-ink"
                }`}
              >
                {o ? "YES" : "NO"}
              </button>
            ))}
          </div>
        </div>
      )}

      <section
        key={String(outcome)}
        className={`flex animate-pop flex-col gap-2 rounded-[26px] px-[22px] py-6 ${
          perfect ? "bg-sun text-night shadow-hero" : "bg-card text-ink"
        }`}
      >
        <span className="text-[13px] font-bold">
          {outcome ? "If it happens:" : "If it doesn't happen:"}{" "}
          <span className="font-semibold">{question.title}</span>
        </span>
        <span className="font-display text-[40px] leading-none font-extrabold tracking-tight sm:text-[44px]">
          {showdownHeadline(s)}
        </span>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span
            className={`font-display text-[64px] leading-none font-extrabold tabular-nums ${
              !perfect && s.you.points < 0 ? "text-loss" : ""
            }`}
          >
            {signedPoints(s.you.points)}
          </span>
          <span className="text-sm font-bold">points · you said {toPercent(player)}%</span>
        </div>
      </section>

      <ol className="flex flex-col gap-2.5">
        {s.lines.map((line, i) => (
          <li
            key={line.id}
            className={`flex animate-rise items-center gap-3 rounded-tile px-3.5 py-3 ${
              line.id === "you" ? "bg-raised ring-2 ring-sun" : "bg-card"
            }`}
            style={{ animationDelay: `${120 + i * 90}ms` }}
          >
            <span className="w-4 text-center font-display font-extrabold text-muted">{i + 1}</span>
            {line.id === "you" ? <YouAvatar /> : <AgentAvatar personaId={line.id as PersonaId} />}
            <span className="min-w-0 flex-1 truncate font-semibold">
              {line.name}{" "}
              <span className="font-medium text-muted">· {toPercent(line.probability)}%</span>
            </span>
            <span
              className={`font-display text-lg font-extrabold tabular-nums ${line.points < 0 ? "text-loss" : ""}`}
            >
              {signedPoints(line.points)}
            </span>
          </li>
        ))}
      </ol>

      <p className="px-1 text-xs leading-normal text-muted">
        Points = 100 × (1 − 4 × Brier). Sure and right: up to +100. Sure and wrong: down to −300.
        Your honest number always scores best.
      </p>

      <div className="flex flex-col gap-3 pt-2">
        <Button variant="light" onClick={brag}>
          {shared === "copied" ? "Copied. Go brag" : "Brag about it"}
        </Button>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={onBack}>Back</Button>
          <Button onClick={onNext}>{nextLabel}</Button>
        </div>
      </div>
    </div>
  );
}
