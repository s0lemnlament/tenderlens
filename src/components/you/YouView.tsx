"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { confidenceWord, signedPoints } from "../../lib/deck.ts";
import { toPercent } from "../../lib/format.ts";
import { pointsFor } from "../../lib/scoring.ts";
import { Button, Card, StatTile, buttonClass } from "../ui.tsx";
import { clearAnswers, useAnswers } from "../play/answers.ts";

/** Your saved calls, simple stats and a sandbox that shows how points work. */
export function YouView({ questions }: { questions: { id: string; title: string }[] }) {
  const answers = useAnswers();
  const calls = questions.flatMap((q) => (answers[q.id] ? [{ ...q, p: answers[q.id].p }] : []));
  const decisiveness = calls.length
    ? Math.round((calls.reduce((sum, c) => sum + Math.abs(c.p - 0.5), 0) / calls.length) * 2 * 100)
    : null;
  const boldest = calls.length
    ? calls.reduce((a, b) => (Math.abs(b.p - 0.5) > Math.abs(a.p - 0.5) ? b : a))
    : null;

  return (
    <div className="flex flex-col gap-5">
      <section className="flex animate-rise flex-col gap-2">
        <h1 className="font-display text-[40px] leading-[1.02] font-extrabold tracking-tight">
          Your <span className="text-sun">calls</span>
        </h1>
        <p className="text-[15px] leading-normal text-muted">
          Saved in this browser for now. Accounts, seasons and a leaderboard come next.
        </p>
      </section>

      <div className="grid grid-cols-3 gap-2.5">
        <StatTile label="Locked" value={`${calls.length}/${questions.length}`} />
        <StatTile label="Decisive" value={decisiveness === null ? "–" : `${decisiveness}%`} />
        <StatTile label="Boldest" value={boldest ? `${toPercent(boldest.p)}%` : "–"} />
      </div>

      {calls.length === 0 ? (
        <Card className="flex flex-col items-start gap-3">
          <p className="font-display text-lg font-extrabold">No calls yet</p>
          <p className="text-sm text-muted">Lock in your first forecast and it shows up here.</p>
          <Link href="/" className={buttonClass("primary", "w-full")}>
            Play now
          </Link>
        </Card>
      ) : (
        <Card className="flex flex-col">
          <ul className="flex flex-col">
            {calls.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-3 border-t border-line py-3 first:border-t-0 first:pt-0"
              >
                <span className="min-w-0 flex-1 text-sm leading-snug font-semibold">{c.title}</span>
                <span className="flex flex-col items-end">
                  <span className="font-display text-xl font-extrabold text-sun tabular-nums">
                    {toPercent(c.p)}%
                  </span>
                  <span className="text-[11px] font-bold text-muted">{confidenceWord(c.p)}</span>
                </span>
              </li>
            ))}
          </ul>
          <Button className="mt-3" onClick={clearAnswers}>
            Clear my calls
          </Button>
        </Card>
      )}

      <ScoringSandbox />
    </div>
  );
}

/** Drag a number and watch what it scores either way. */
function ScoringSandbox() {
  const [p, setP] = useState(0.8);
  const percent = toPercent(p);
  const ifYes = pointsFor(p, true);
  const ifNo = pointsFor(p, false);
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-extrabold">How points work</h2>
        <p className="text-sm text-muted">
          Sure and right pays. Sure and wrong hurts a lot more. Your honest number scores best.
        </p>
      </div>
      <label htmlFor="sandbox" className="text-xs font-bold text-muted">
        If you said <span className="text-sun">{percent}%</span>
      </label>
      <input
        id="sandbox"
        type="range"
        min={0}
        max={100}
        step={1}
        value={percent}
        onChange={(e) => setP(Number(e.target.value) / 100)}
        className="slider"
        style={{ "--fill": `${percent}%` } as CSSProperties}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <Outcome label="It happens" points={ifYes} />
        <Outcome label="It doesn't" points={ifNo} />
      </div>
    </Card>
  );
}

function Outcome({ label, points }: { label: string; points: number }) {
  return (
    <div className="flex flex-col gap-1 rounded-tile bg-raised p-3">
      <span className="text-[11px] font-semibold text-muted">{label}</span>
      <span
        className={`font-display text-3xl font-extrabold tabular-nums ${points < 0 ? "text-loss" : "text-ink"}`}
      >
        {signedPoints(points)}
      </span>
    </div>
  );
}
