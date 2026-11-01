"use client";

import Link from "next/link";
import { consensus, type DeckQuestion } from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { Button, Card, StatTile, buttonClass } from "../ui.tsx";
import type { Answers } from "./answers.ts";

/** End of the deck: your calls next to the AI average, and what happens next. */
export function DeckSummary({
  deck,
  answers,
  onOpen,
  onRestart,
}: {
  deck: DeckQuestion[];
  answers: Answers;
  onOpen: (index: number) => void;
  onRestart: () => void;
}) {
  const rows = deck.map((q, i) => ({
    q,
    i,
    you: answers[q.id]?.p ?? null,
    ai: consensus(q),
  }));
  const gaps = rows.flatMap((r) =>
    r.you !== null && r.ai !== null ? [Math.abs(toPercent(r.you) - toPercent(r.ai))] : [],
  );
  const locked = rows.filter((r) => r.you !== null).length;
  const avgGap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
  const boldest = gaps.length ? Math.max(...gaps) : null;

  return (
    <div className="flex animate-rise flex-col gap-5">
      <section className="flex flex-col gap-2 rounded-[26px] bg-sun px-[22px] py-6 text-night shadow-hero">
        <span className="text-[13px] font-bold">Deck done</span>
        <span className="font-display text-[40px] leading-none font-extrabold tracking-tight">
          {locked === deck.length ? "All calls locked" : `${locked} of ${deck.length} locked`}
        </span>
        <span className="text-sm font-bold">
          Points land when the questions resolve. Come back to see who was right.
        </span>
      </section>

      <div className="grid grid-cols-3 gap-2.5">
        <StatTile label="Locked" value={`${locked}/${deck.length}`} />
        <StatTile label="Avg gap vs AI" value={avgGap === null ? "–" : `${avgGap} pts`} />
        <StatTile label="Boldest call" value={boldest === null ? "–" : `${boldest} pts`} />
      </div>

      <Card className="flex flex-col gap-1">
        <h3 className="pb-2 font-display text-lg font-extrabold">Your calls</h3>
        <ul className="flex flex-col">
          {rows.map(({ q, i, you, ai }) => (
            <li key={q.id} className="border-t border-line first:border-t-0">
              <button
                type="button"
                onClick={() => onOpen(i)}
                className="flex w-full cursor-pointer flex-col gap-2 py-3 text-left"
              >
                <span className="text-sm leading-snug font-semibold hover:text-sun-soft">
                  {q.title}
                </span>
                <span className="flex items-center gap-2 text-xs font-bold">
                  <span className={you === null ? "text-muted" : "text-sun"}>
                    You {you === null ? "–" : `${toPercent(you)}%`}
                  </span>
                  <span className="text-muted">vs</span>
                  <span className="text-muted">AI {ai === null ? "–" : `${toPercent(ai)}%`}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Button onClick={onRestart}>Start over</Button>
        <Link href="/you" className={buttonClass("ghost")}>
          Your profile
        </Link>
      </div>
    </div>
  );
}
