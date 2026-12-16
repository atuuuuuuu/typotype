import { describe, expect, it } from "vitest";

import {
  RACE_KIND,
  raceTag,
  readRaceEvent,
} from "../../src/ts/race/relay-room";

const tag = raceTag("ABC234");
const ev = (content: unknown, p: Record<string, unknown> = {}): unknown => ({
  kind: RACE_KIND,
  tags: [["t", tag]],
  content: typeof content === "string" ? content : JSON.stringify(content),
  ...p,
});

describe("readRaceEvent", () => {
  it("reads a broadcast from someone else", () => {
    expect(
      readRaceEvent(ev({ from: "b", a: "player", d: 1 }), tag, "a"),
    ).toEqual({ from: "b", a: "player", d: 1 });
  });

  it("reads a message addressed to this tab", () => {
    expect(
      readRaceEvent(ev({ from: "b", to: "a", a: "clock", d: 5 }), tag, "a"),
    ).toEqual({ from: "b", to: "a", a: "clock", d: 5 });
  });

  it("drops own echoes, messages for others, other rooms and junk", () => {
    expect(readRaceEvent(ev({ from: "a", a: "player" }), tag, "a")).toBeNull();
    expect(
      readRaceEvent(ev({ from: "b", to: "c", a: "clock" }), tag, "a"),
    ).toBeNull();
    expect(
      readRaceEvent(ev({ from: "b", a: "x" }), raceTag("OTHER1"), "a"),
    ).toBeNull();
    expect(
      readRaceEvent(ev({ from: "b", a: "x" }, { kind: 1 }), tag, "a"),
    ).toBeNull();
    expect(readRaceEvent(ev("not json"), tag, "a")).toBeNull();
    expect(readRaceEvent(ev({ a: "x" }), tag, "a")).toBeNull();
    expect(readRaceEvent(null, tag, "a")).toBeNull();
  });
});
