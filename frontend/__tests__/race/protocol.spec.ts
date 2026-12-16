import { describe, expect, it } from "vitest";

import {
  AD_TTL_MS,
  ClockSample,
  COUNTDOWN_MS,
  electHost,
  endRace,
  estimateOffset,
  isNewer,
  mergePlayers,
  parseRoster,
  liveAds,
  MAX_RACERS,
  newRace,
  parseAd,
  parsePlayer,
  parseSnapshot,
  phaseAt,
  raceOver,
  readyRacers,
  rematch,
  RoomAd,
  roomAd,
  Snapshot,
  takeOver,
} from "../../src/ts/race/protocol";
import { Player } from "../../src/ts/race/race-utils";

const player = (p: Partial<Player> = {}): Player => ({
  name: "x",
  raceId: "",
  typed: 0,
  wpm: 0,
  acc: 100,
  finishMs: null,
  readyRound: 0,
  syncedTo: "h",
  seq: 1,
  ...p,
});

const waiting = (p: Partial<Snapshot> = {}): Snapshot => ({
  host: "h",
  epoch: 0,
  version: 0,
  round: 0,
  config: {
    name: "h's room",
    language: "english",
    length: "medium",
    isPublic: true,
    mode: "quote",
    punctuation: true,
    numbers: false,
  },
  stage: "waiting",
  race: null,
  results: [],
  ...p,
});

const passage = { raceId: "R1", text: "abc def", source: "s" };

/**
 * A device whose clock reads realTime + skew, reached over a link with the
 * given one-way delays. Samples its offset to a host like connection.ts does.
 */
function measure(
  skew: number,
  hostSkew: number,
  up: number[],
  down: number[],
): number {
  let real = 1_000_000;
  const samples: ClockSample[] = up.map((u, i) => {
    const t0 = real + skew;
    real += u;
    const hostNow = real + hostSkew;
    real += down[i] ?? 0;
    const t1 = real + skew;
    real += 50;
    return { t0, hostNow, t1 };
  });
  const est = estimateOffset(samples);
  if (est === null) throw new Error("no estimate");
  return est.offset;
}

describe("clock sync", () => {
  it("recovers the clock difference on a symmetric link", () => {
    expect(measure(-30_000, 0, [40, 40], [40, 40])).toBe(30_000);
    expect(measure(5000, -2000, [10], [10])).toBe(-7000);
  });

  it("trusts the fastest round trip, so one slow sample does not skew it", () => {
    // second sample has 900 ms of one-sided queueing
    const offset = measure(12_345, 0, [30, 900, 31], [30, 20, 31]);
    expect(Math.abs(offset - -12_345)).toBeLessThanOrEqual(1);
  });

  it("returns null without usable samples", () => {
    expect(estimateOffset([])).toBeNull();
    expect(estimateOffset([{ t0: 10, hostNow: 0, t1: 5 }])).toBeNull();
  });

  it("starts every racer at the same real moment despite skew and latency", () => {
    const hostSkew = 0;
    // [clock skew, one-way latency] per racer; one racer is 250 ms away
    const racers: [number, number][] = [
      [0, 5],
      [45_000, 30],
      [-90_000, 60],
      [3_700, 250],
      [-12, 10],
    ];
    const snap = newRace(waiting(), ["a", "b"], passage, 2_000_000);
    const startAt = snap.race?.startAt ?? 0;
    const realStarts = racers.map(([skew, lat]) => {
      const offset = measure(skew, hostSkew, [lat, lat, lat], [lat, lat, lat]);
      const localStart = startAt - offset;
      // the local clock reads localStart when real time is localStart - skew
      return localStart - skew;
    });
    const spread = Math.max(...realStarts) - Math.min(...realStarts);
    expect(spread).toBeLessThanOrEqual(1);
  });

  it("an asymmetric link costs at most half the asymmetry", () => {
    const offset = measure(0, 0, [10], [110]);
    expect(Math.abs(offset)).toBeLessThanOrEqual(50);
  });

  it("a late snapshot does not move the start", () => {
    const snap = newRace(waiting(), ["a", "b"], passage, 0);
    // a racer who hears about the race 4 s late still sees the same start
    expect(phaseAt(snap, 4000)).toBe("countdown");
    expect(phaseAt(snap, COUNTDOWN_MS - 1)).toBe("countdown");
    expect(phaseAt(snap, COUNTDOWN_MS)).toBe("racing");
  });
});

describe("room lifecycle", () => {
  const online = new Set(["h", "a", "b", "c"]);

  it("only racers who are ready this round and synced to the host count", () => {
    const players = {
      h: player(),
      a: player(),
      b: player({ readyRound: -1 }),
      c: player({ syncedTo: "old" }),
      gone: player(),
    };
    expect(readyRacers(waiting(), players, online)).toEqual(["a", "h"]);
    expect(readyRacers(waiting({ round: 1 }), players, online)).toEqual([]);
  });

  it("locks participants and schedules the start in the future", () => {
    const snap = newRace(waiting(), ["a", "h"], passage, 1000);
    expect(snap.stage).toBe("race");
    expect(snap.version).toBe(1);
    expect(snap.race?.startAt).toBe(1000 + COUNTDOWN_MS);
    expect(snap.race?.participants).toEqual(["a", "h"]);
    expect(snap.race?.deadline).toBeGreaterThan(snap.race?.startAt ?? 0);
  });

  it("ends when every online participant finished or the deadline passes", () => {
    const snap = newRace(waiting(), ["a", "h"], passage, 0);
    const t = COUNTDOWN_MS + 1000;
    const done = player({ raceId: "R1", typed: 7, finishMs: 900 });
    const typing = player({ raceId: "R1", typed: 3 });
    expect(raceOver(snap, { a: done, h: typing }, online, t)).toBe(false);
    expect(raceOver(snap, { a: done, h: done }, online, t)).toBe(true);
    // h dropped out: nobody left to wait for
    expect(raceOver(snap, { a: done, h: typing }, new Set(["a"]), t)).toBe(
      true,
    );
    // never during the countdown
    expect(raceOver(snap, { a: done, h: done }, online, 10)).toBe(false);
    expect(
      raceOver(
        snap,
        { a: typing, h: typing },
        online,
        snap.race?.deadline ?? 0,
      ),
    ).toBe(true);
  });

  it("ranks finishers by time, then the rest by progress", () => {
    const snap = newRace(waiting(), ["a", "b", "h"], passage, 0);
    const end = endRace(snap, {
      a: player({ name: "a", raceId: "R1", typed: 7, finishMs: 900 }),
      b: player({ name: "b", raceId: "R1", typed: 7, finishMs: 700 }),
      h: player({ name: "h", raceId: "R1", typed: 2 }),
    });
    expect(end.stage).toBe("finished");
    expect(end.results.map((r) => r.userId)).toEqual(["b", "a", "h"]);
    expect(end.results[2]?.finishMs).toBeNull();
  });

  it("a rematch reopens the room and clears everyone's ready", () => {
    const snap = rematch(
      endRace(newRace(waiting(), ["a", "h"], passage, 0), {}),
    );
    expect(snap.stage).toBe("waiting");
    expect(snap.round).toBe(1);
    expect(snap.race).toBeNull();
    expect(readyRacers(snap, { a: player(), h: player() }, online)).toEqual([]);
  });
});

describe("host migration", () => {
  it("everyone elects the same host", () => {
    expect(electHost(["c", "a", "b"])).toBe("a");
    expect(electHost(new Set(["b", "c"]))).toBe("b");
    expect(electHost([])).toBeNull();
  });

  it("orders snapshots so all peers converge", () => {
    const base = waiting({ version: 5 });
    expect(isNewer(null, base)).toBe(true);
    expect(isNewer(base, { ...base, version: 6 })).toBe(true);
    expect(isNewer(base, { ...base, version: 4 })).toBe(false);
    // a new host's first snapshot beats the old host's later ones
    expect(isNewer(base, { ...base, epoch: 1, version: 0, host: "z" })).toBe(
      true,
    );
    // two peers took over at once: the lower id wins on both sides
    const x = { ...base, epoch: 1, host: "x", version: 3 };
    const y = { ...base, epoch: 1, host: "y", version: 0 };
    expect(isNewer(y, x)).toBe(true);
    expect(isNewer(x, y)).toBe(false);
  });

  it("keeps the race on the same real start after a host change", () => {
    // new host's clock is 8 s behind the old host's
    const old = newRace(waiting(), ["a", "b"], passage, 50_000);
    const next = takeOver(old, "a", 8000);
    expect(next.host).toBe("a");
    expect(next.epoch).toBe(1);
    expect(next.race?.startAt).toBe((old.race?.startAt ?? 0) - 8000);
    expect(next.race?.participants).toEqual(["a", "b"]);
    expect(isNewer(old, next)).toBe(true);
  });
});

describe("room discovery", () => {
  const ad = (p: Partial<RoomAd> = {}): RoomAd => ({
    code: "ABC234",
    open: true,
    name: "room",
    host: "h",
    players: 1,
    ready: 1,
    max: MAX_RACERS,
    language: "english",
    length: "medium",
    mode: "quote",
    ...p,
  });

  it("advertises only public rooms that are waiting and not full", () => {
    const online = new Set(["h"]);
    expect(roomAd("ABC234", waiting(), {}, online).open).toBe(true);
    const priv = waiting({
      config: { ...waiting().config, isPublic: false },
    });
    expect(roomAd("ABC234", priv, {}, online).open).toBe(false);
    const racing = newRace(waiting(), ["h", "a"], passage, 0);
    expect(roomAd("ABC234", racing, {}, online).open).toBe(false);
    const finished = endRace(racing, {});
    expect(roomAd("ABC234", finished, {}, online).open).toBe(false);
    const full = new Set(Array.from({ length: MAX_RACERS }, (_, i) => `${i}`));
    expect(roomAd("ABC234", waiting(), {}, full).open).toBe(false);
  });

  it("counts the host as ready", () => {
    const online = new Set(["h", "a"]);
    const a = roomAd("ABC234", waiting(), { a: player() }, online);
    expect(a.players).toBe(2);
    expect(a.ready).toBe(2);
  });

  it("drops ads that stopped repeating, closed or filled up", () => {
    const seen = [
      { ad: ad({ code: "AAAAAA", players: 2 }), from: "1", seenAt: 1000 },
      { ad: ad({ code: "BBBBBB", players: 5 }), from: "2", seenAt: 1000 },
      { ad: ad({ code: "CCCCCC" }), from: "3", seenAt: 1000 - AD_TTL_MS },
      { ad: ad({ code: "DDDDDD", open: false }), from: "4", seenAt: 1000 },
      {
        ad: ad({ code: "EEEEEE", players: MAX_RACERS }),
        from: "5",
        seenAt: 1000,
      },
    ];
    expect(liveAds(seen, 1000).map((a) => a.code)).toEqual([
      "BBBBBB",
      "AAAAAA",
    ]);
    expect(liveAds(seen, 1000 + AD_TTL_MS)).toEqual([]);
  });
});

describe("player relay", () => {
  it("keeps the newest copy and ignores reports about self", () => {
    const known = { a: player({ seq: 5, typed: 5 }), me: player({ seq: 1 }) };
    const merged = mergePlayers(
      known,
      {
        a: player({ seq: 4, typed: 1 }),
        b: player({ seq: 1 }),
        me: player({ seq: 99, typed: 99 }),
      },
      "me",
    );
    expect(merged["a"]?.typed).toBe(5);
    expect(merged["b"]).toBeDefined();
    expect(merged["me"]?.typed).toBe(0);
    expect(
      mergePlayers(known, { a: player({ seq: 6, typed: 6 }) }, "me")["a"]
        ?.typed,
    ).toBe(6);
    // nothing new: same object, no re-render
    expect(mergePlayers(known, { a: player({ seq: 5 }) }, "me")).toBe(known);
  });

  it("drops invalid roster entries", () => {
    expect(Object.keys(parseRoster({ a: player(), b: { name: 1 } }))).toEqual([
      "a",
    ]);
    expect(parseRoster("nope")).toEqual({});
  });
});

describe("validation of peer messages", () => {
  it("accepts well formed messages", () => {
    const snap = newRace(waiting(), ["a"], passage, 0);
    expect(parseSnapshot(structuredClone(snap))).toEqual(snap);
    expect(parsePlayer(player())).toEqual(player());
    expect(
      parseAd({
        code: "ABC234",
        open: true,
        name: "r",
        host: "h",
        players: 1,
        ready: 1,
        max: 8,
        language: "english",
        length: "short",
        mode: "quote",
      }),
    ).not.toBeNull();
  });

  it("rejects malformed or oversized messages", () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot({ ...waiting(), stage: "lol" })).toBeNull();
    expect(parseSnapshot({ ...waiting(), stage: "race" })).toBeNull();
    expect(parseSnapshot({ ...waiting(), config: { name: "x" } })).toBeNull();
    expect(parsePlayer({ ...player(), name: "x".repeat(50) })).toBeNull();
    expect(parsePlayer({ ...player(), wpm: Number.NaN })).toBeNull();
    expect(parseAd({ code: "../../x" })).toBeNull();
    expect(
      parseSnapshot({
        ...newRace(waiting(), ["a"], passage, 0),
        race: {
          ...passage,
          startAt: 0,
          deadline: 1,
          participants: Array.from({ length: 20 }, () => "p"),
        },
      }),
    ).toBeNull();
  });
});
