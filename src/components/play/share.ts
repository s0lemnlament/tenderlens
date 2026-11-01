"use client";

export type ShareResult = "shared" | "copied" | "failed";

/** Native share sheet where there is one, the clipboard otherwise. */
export async function shareText(text: string): Promise<ShareResult> {
  const url = window.location.origin;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text, url });
      return "shared";
    } catch (err) {
      // The person closed the sheet: nothing to report.
      if (err instanceof DOMException && err.name === "AbortError") return "failed";
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    return "copied";
  } catch {
    return "failed";
  }
}
