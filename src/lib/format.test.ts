import { describe, expect, it } from "vitest";
import { closesLabel, domainOf, toPercent } from "./format";

describe("closesLabel", () => {
  it("formats the deadline as a date", () => {
    expect(closesLabel("2026-12-31")).toBe("Closes Dec 31, 2026");
    expect(closesLabel("2027-06-30")).toBe("Closes Jun 30, 2027");
  });

  it("falls back to the raw value", () => {
    expect(closesLabel("soon")).toBe("Closes soon");
  });
});

describe("domainOf", () => {
  it("strips www and falls back to the input", () => {
    expect(domainOf("https://www.reuters.com/a/b")).toBe("reuters.com");
    expect(domainOf("nonsense")).toBe("nonsense");
  });
});

describe("toPercent", () => {
  it("rounds to whole percent", () => {
    expect(toPercent(0.416)).toBe(42);
    expect(toPercent(0)).toBe(0);
    expect(toPercent(1)).toBe(100);
  });
});
