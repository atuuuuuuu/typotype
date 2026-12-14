import { describe, expect, it } from "vitest";

import {
  correctPrefix,
  makeRoomCode,
  normalizeRoomCode,
  Player,
  standings,
  wpm,
} from "../../../src/ts/race/race-utils";
import {
  streak,
  todayKey,
  wordsFor,
  WORD_COUNT,
} from "../../../src/ts/test/engine/daily-challenge";
import { fromCode, toCode } from "../../../src/ts/theme/local-themes";

const player = (p: Partial<Player>): Player => ({
  name: "x",
  raceId: "r",
  typed: 0,
  wpm: 0,
  acc: 100,
  finishMs: null,
  readyRound: -1,
  syncedTo: "",
  seq: 0,
  ...p,
});

describe("race utils", () => {
  it("makes and normalizes room codes", () => {
    expect(makeRoomCode()).toMatch(/^[A-Z2-9]{6}$/);
    expect(normalizeRoomCode(" ab-c12xyz ")).toBe("ABC12X");
  });

  it("counts the correct prefix", () => {
    expect(correctPrefix("hello", "hel")).toBe(3);
    expect(correctPrefix("hello", "hex")).toBe(2);
    expect(correctPrefix("hi", "hi there")).toBe(2);
  });

  it("computes wpm", () => {
    expect(wpm(50, 60000)).toBe(10);
    expect(wpm(10, 0)).toBe(0);
  });

  it("ranks finished players first, then by progress", () => {
    const ranked = standings(
      [
        ["a", player({ typed: 10 })],
        ["b", player({ typed: 50, finishMs: 9000 })],
        ["c", player({ typed: 50, finishMs: 7000 })],
        ["d", player({ typed: 30 })],
        ["old", player({ raceId: "other", typed: 99 })],
      ],
      "r",
    ).map(([id]) => id);
    expect(ranked).toEqual(["c", "b", "d", "a"]);
  });
});

describe("daily challenge", () => {
  const list = ["a", "b", "c", "d", "e", "f", "g"];

  it("gives everyone the same words for a day", () => {
    expect(wordsFor("2026-12-11", list)).toEqual(wordsFor("2026-12-11", list));
    expect(wordsFor("2026-12-11", list)).toHaveLength(WORD_COUNT);
    expect(wordsFor("2026-12-11", list)).not.toEqual(
      wordsFor("2026-12-12", list),
    );
  });

  it("counts the daily streak", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    expect(todayKey(now)).toBe("2026-12-11");
    const days = { "2026-12-09": 1, "2026-12-10": 1, "2026-12-11": 1 };
    expect(streak(days, now)).toBe(3);
    // today not played yet: the streak from yesterday still counts
    expect(streak({ "2026-12-10": 1 }, now)).toBe(1);
    expect(streak({ "2026-12-08": 1 }, now)).toBe(0);
  });
});

describe("theme codes", () => {
  it("round-trips a theme", () => {
    const colors = [
      "#111111",
      "#222222",
      "#333333",
      "#444444",
      "#555555",
      "#666666",
      "#777777",
      "#888888",
      "#999999",
      "#aaaaaa",
    ] as const;
    const code = toCode({ name: "my: theme", colors: [...colors] });
    expect(fromCode(code)).toEqual({ name: "my: theme", colors });
  });

  it("rejects junk", () => {
    expect(fromCode("hello")).toBeNull();
    expect(fromCode("typotype:x:123")).toBeNull();
  });
});
