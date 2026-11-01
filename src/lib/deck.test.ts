import { describe, expect, it } from "vitest";
import {
  confidenceWord,
  consensus,
  showdown,
  showdownHeadline,
  signedPoints,
  versusAi,
  type DeckQuestion,
} from "./deck";

const Q: DeckQuestion = {
  id: "q",
  title: "Will it happen?",
  resolutionCriteria: "It happens.",
  deadline: "2026-12-31",
  category: "tech",
  agents: [
    { personaId: "stats-nerd", name: "Stats Nerd", model: "m", probability: 0.41, reasoning: "" },
    {
      personaId: "hype-believer",
      name: "Hype-Believer",
      model: "m",
      probability: 0.63,
      reasoning: "",
    },
    { personaId: "skeptic", name: "Skeptic", error: "down" },
  ],
  sources: [],
  sourcesHidden: false,
};

describe("consensus", () => {
  it("averages only agents that answered", () => {
    expect(consensus(Q)).toBeCloseTo(0.52, 10);
  });

  it("is null when nobody answered", () => {
    expect(consensus({ ...Q, agents: [Q.agents[2]] })).toBeNull();
  });
});

describe("confidenceWord", () => {
  it("covers the whole range", () => {
    expect(confidenceWord(0)).toBe("No way");
    expect(confidenceWord(0.2)).toBe("Unlikely");
    expect(confidenceWord(0.5)).toBe("Coin flip");
    expect(confidenceWord(0.8)).toBe("Likely");
    expect(confidenceWord(1)).toBe("Sure thing");
  });
});

describe("versusAi", () => {
  it("describes the gap in whole points", () => {
    expect(versusAi(0.5, 0.51)).toBe("right with the AIs. Safe play.");
    expect(versusAi(0.78, 0.42)).toBe("36 pts above the AIs. Bold move.");
    expect(versusAi(0.3, 0.4)).toBe("10 pts below the AIs. Small edge.");
  });
});

describe("showdown", () => {
  it("ranks everyone by points and counts head-to-heads", () => {
    const s = showdown(Q, 0.78, true);
    expect(s.lines.map((l) => l.id)).toEqual(["you", "hype-believer", "stats-nerd"]);
    expect(s.you.points).toBe(81);
    expect(s).toMatchObject({ wins: 2, ties: 0, losses: 0 });
  });

  it("counts losses when the player is wrong", () => {
    const s = showdown(Q, 0.78, false);
    expect(s).toMatchObject({ wins: 0, losses: 2 });
    expect(s.lines[0].id).toBe("stats-nerd");
  });
});

describe("showdownHeadline", () => {
  it("names the outcome", () => {
    expect(showdownHeadline({ wins: 3, ties: 0, losses: 0 })).toBe("You beat all 3 AIs");
    expect(showdownHeadline({ wins: 1, ties: 0, losses: 0 })).toBe("You beat the AI");
    expect(showdownHeadline({ wins: 1, ties: 0, losses: 2 })).toBe("You beat 1 of 3 AIs");
    expect(showdownHeadline({ wins: 0, ties: 1, losses: 2 })).toBe("Dead even with the AIs");
    expect(showdownHeadline({ wins: 0, ties: 0, losses: 3 })).toBe("The AIs got you");
    expect(showdownHeadline({ wins: 0, ties: 0, losses: 0 })).toBe("No AI to beat");
  });
});

describe("signedPoints", () => {
  it("uses a real minus sign", () => {
    expect(signedPoints(81)).toBe("+81");
    expect(signedPoints(0)).toBe("0");
    expect(signedPoints(-39)).toBe("−39");
  });
});
