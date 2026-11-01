"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";

/**
 * The player's locked forecasts, kept in this browser until accounts exist.
 * Keyed by question id; `p` is a probability 0–1.
 */
const KEY = "outpredict.answers.v1";

const AnswersSchema = z
  .record(z.string(), z.object({ p: z.number().min(0).max(1), lockedAt: z.string() }))
  .catch({});

export type Answers = z.infer<typeof AnswersSchema>;

const EMPTY: Answers = {};
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: Answers = EMPTY;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function snapshot(): Answers {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cached = raw ? AnswersSchema.parse(JSON.parse(raw)) : EMPTY;
    } catch {
      cached = EMPTY;
    }
  }
  return cached;
}

function write(next: Answers): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode or full storage: the answer lives until reload.
    cachedRaw = JSON.stringify(next);
    cached = next;
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useAnswers(): Answers {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

export function lockAnswer(id: string, p: number): void {
  write({ ...snapshot(), [id]: { p, lockedAt: new Date().toISOString() } });
}

export function unlockAnswer(id: string): void {
  const next = { ...snapshot() };
  delete next[id];
  write(next);
}

export function clearAnswers(): void {
  write({});
}
