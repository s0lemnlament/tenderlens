const CLOSE_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Closes Dec 31, 2026" for a YYYY-MM-DD deadline; the raw value when it is not a date. */
export function closesLabel(deadline: string): string {
  const time = Date.parse(`${deadline}T00:00:00Z`);
  return `Closes ${Number.isNaN(time) ? deadline : CLOSE_DATE.format(time)}`;
}

/** Host name without "www.", or the input itself when it is not a URL. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Probability 0–1 as a whole percentage for the UI. */
export function toPercent(probability: number): number {
  return Math.round(probability * 100);
}
