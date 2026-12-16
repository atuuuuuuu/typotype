// pure rules for multiplayer rooms and the public lobby (no network, unit tested)
//
// Time: every shared timestamp (startAt, deadline) is in the HOST's clock.
// Each racer measures offset = hostClock - localClock with request/response
// samples and converts: localTime = hostTime - offset. Typing opens when the
// local clock reaches the converted start, so a late message never moves the
// start, and two devices with different system clocks still start together.

import { Player } from "./race-utils";

export const MAX_RACERS = 8;
export const MIN_RACERS = 2;
export const COUNTDOWN_MS = 5000;
// a directory ad is dropped when its host has not repeated it for this long
// (hosts repeat every 10 s, so three missed heartbeats)
export const AD_TTL_MS = 35_000;

export const LENGTHS = ["short", "medium", "long"] as const;
export type QuoteLength = (typeof LENGTHS)[number];
// characters per length; quotes outside the range are not picked
export const LENGTH_RANGE: Record<QuoteLength, [number, number]> = {
  short: [60, 150],
  medium: [151, 350],
  long: [351, 700],
};
export const LANGUAGES = [
  "english",
  "spanish",
  "french",
  "german",
  "portuguese",
  "italian",
  "russian",
  "dutch",
  "polish",
  "turkish",
  "indonesian",
  "swedish",
  "ukrainian",
] as const;

export const MODES = ["quote", "words"] as const;
export type RaceMode = (typeof MODES)[number];
// words per length in words mode
export const WORD_COUNT: Record<QuoteLength, number> = {
  short: 15,
  medium: 35,
  long: 70,
};

export type RoomConfig = {
  name: string;
  language: string;
  length: QuoteLength;
  isPublic: boolean;
  mode: RaceMode;
  // words mode: add capitals and marks; quote mode: false strips them
  punctuation: boolean;
  // words mode only: mix in numbers
  numbers: boolean;
};

/** Settings a new room starts with: a quote as written. */
export const DEFAULT_RACE_SETTINGS = {
  mode: "quote",
  punctuation: true,
  numbers: false,
} as const satisfies Partial<RoomConfig>;

/** A quote without punctuation or capitals: lowercase words and spaces only. */
export function plainText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A words-mode passage: random words from the list, with optional marks and numbers. */
export function wordsPassage(
  list: readonly string[],
  count: number,
  opts: { punctuation: boolean; numbers: boolean },
  rand: () => number = Math.random,
): string {
  const pick = <T>(xs: readonly T[]): T =>
    xs[Math.floor(rand() * xs.length)] as T;
  const words: string[] = [];
  let prevBase = "";
  for (let i = 0; i < count; i++) {
    let w: string;
    if (opts.numbers && rand() < 0.15) {
      w = String(Math.floor(rand() * 10 ** (1 + Math.floor(rand() * 4))));
    } else {
      w = pick(list).toLowerCase();
      // keep a word from sitting right after itself; a few tries, never forever
      for (let t = 0; t < 5 && w === prevBase; t++) {
        w = pick(list).toLowerCase();
      }
    }
    prevBase = w;
    if (opts.punctuation) {
      const prev = words[i - 1];
      if (prev === undefined || /[.?!]$/.test(prev)) {
        w = w.charAt(0).toUpperCase() + w.slice(1);
      }
      if (i === count - 1) {
        w += ".";
      } else {
        const r = rand();
        if (r < 0.1) w += ",";
        else if (r < 0.17) w += ".";
        else if (r < 0.2) w += "?";
        else if (r < 0.22) w += "!";
      }
    }
    words.push(w);
  }
  return words.join(" ");
}

export type Race = {
  raceId: string;
  text: string;
  source: string;
  // host clock
  startAt: number;
  // host clock: unfinished racers are DNF after this
  deadline: number;
  // user ids locked when the countdown starts
  participants: string[];
};

export type Result = {
  userId: string;
  name: string;
  wpm: number;
  acc: number;
  // null: did not finish
  finishMs: number | null;
};

export type Stage = "waiting" | "race" | "finished";

export type Snapshot = {
  host: string;
  // bumped on every host change, so the new host's snapshots win
  epoch: number;
  // bumped on every change by the host
  version: number;
  // bumped on every new race; a racer is ready when readyRound === round
  round: number;
  config: RoomConfig;
  stage: Stage;
  race: Race | null;
  results: Result[];
};

export type Phase = "waiting" | "countdown" | "racing" | "finished";

export type RoomAd = {
  code: string;
  // false: the room closed, started or filled up; drop it now
  open: boolean;
  name: string;
  // host's player name
  host: string;
  players: number;
  ready: number;
  max: number;
  language: string;
  length: QuoteLength;
  mode: RaceMode;
};

export type ClockSample = { t0: number; hostNow: number; t1: number };

/** Offset (host minus local clock) from the sample with the shortest round trip. */
export function estimateOffset(
  samples: ClockSample[],
): { offset: number; rtt: number } | null {
  let best: { offset: number; rtt: number } | null = null;
  for (const s of samples) {
    const rtt = s.t1 - s.t0;
    if (rtt < 0) continue;
    // assume the reply took half the round trip
    const offset = s.hostNow - (s.t0 + s.t1) / 2;
    if (best === null || rtt < best.rtt) best = { offset, rtt };
  }
  return best;
}

/** Total order over snapshots: higher epoch, then lower host id, then higher version. */
export function isNewer(current: Snapshot | null, next: Snapshot): boolean {
  if (current === null) return true;
  if (next.epoch !== current.epoch) return next.epoch > current.epoch;
  if (next.host !== current.host) return next.host < current.host;
  return next.version > current.version;
}

/** Every peer picks the same host from the same set of users. */
export function electHost(userIds: Iterable<string>): string | null {
  let best: string | null = null;
  for (const id of userIds) if (best === null || id < best) best = id;
  return best;
}

export function phaseAt(snap: Snapshot, hostNow: number): Phase {
  if (snap.stage === "waiting") return "waiting";
  if (snap.stage === "finished" || snap.race === null) return "finished";
  return hostNow < snap.race.startAt ? "countdown" : "racing";
}

export function raceDeadline(startAt: number, textLength: number): number {
  // room for a 20 wpm typist, at least a minute
  return startAt + Math.max(60_000, textLength * 600);
}

/** Online racers who pressed ready this round and know the host's clock. */
export function readyRacers(
  snap: Snapshot,
  players: Record<string, Player>,
  online: Set<string>,
): string[] {
  return Object.entries(players)
    .filter(
      ([id, p]) =>
        online.has(id) &&
        p.readyRound === snap.round &&
        p.syncedTo === snap.host,
    )
    .map(([id]) => id)
    .sort();
}

export function newRace(
  snap: Snapshot,
  participants: string[],
  passage: { raceId: string; text: string; source: string },
  hostNow: number,
): Snapshot {
  const startAt = hostNow + COUNTDOWN_MS;
  return {
    ...snap,
    version: snap.version + 1,
    stage: "race",
    results: [],
    race: {
      ...passage,
      startAt,
      deadline: raceDeadline(startAt, passage.text.length),
      participants: participants.slice(0, MAX_RACERS),
    },
  };
}

/** The race is over at the deadline, or when no online participant is still typing. */
export function raceOver(
  snap: Snapshot,
  players: Record<string, Player>,
  online: Set<string>,
  hostNow: number,
): boolean {
  const race = snap.race;
  if (snap.stage !== "race" || race === null) return false;
  if (hostNow >= race.deadline) return true;
  if (hostNow < race.startAt) return false;
  return race.participants.every((id) => {
    const p = players[id];
    const finished = p?.raceId === race.raceId && p.finishMs !== null;
    return finished || !online.has(id);
  });
}

export function finalResults(
  race: Race,
  players: Record<string, Player>,
): Result[] {
  return race.participants
    .map((id) => {
      const p = players[id];
      const inRace = p?.raceId === race.raceId;
      return {
        userId: id,
        name: p?.name ?? "?",
        wpm: inRace ? p.wpm : 0,
        acc: inRace ? p.acc : 0,
        finishMs: inRace ? p.finishMs : null,
        typed: inRace ? p.typed : 0,
      };
    })
    .sort((a, b) => {
      if (a.finishMs !== null && b.finishMs !== null) {
        return a.finishMs - b.finishMs;
      }
      if (a.finishMs !== null) return -1;
      if (b.finishMs !== null) return 1;
      return b.typed - a.typed;
    })
    .map(({ typed: _, ...r }) => r);
}

export function endRace(
  snap: Snapshot,
  players: Record<string, Player>,
): Snapshot {
  return {
    ...snap,
    version: snap.version + 1,
    stage: "finished",
    results: snap.race === null ? [] : finalResults(snap.race, players),
  };
}

/** Back to the waiting room; everyone has to press ready again. */
export function rematch(snap: Snapshot, config?: RoomConfig): Snapshot {
  return {
    ...snap,
    version: snap.version + 1,
    round: snap.round + 1,
    stage: "waiting",
    race: null,
    results: [],
    config: config ?? snap.config,
  };
}

/**
 * The new host's snapshot after the old one left. Race times move into the
 * new host's clock: offsetToOld = oldHostClock - newHostClock.
 */
export function takeOver(
  snap: Snapshot,
  self: string,
  offsetToOld: number,
): Snapshot {
  const race =
    snap.race === null
      ? null
      : {
          ...snap.race,
          startAt: Math.round(snap.race.startAt - offsetToOld),
          deadline: Math.round(snap.race.deadline - offsetToOld),
        };
  return { ...snap, host: self, epoch: snap.epoch + 1, version: 0, race };
}

/** What the host puts in the public lobby. Not joinable: open false. */
export function roomAd(
  code: string,
  snap: Snapshot,
  players: Record<string, Player>,
  online: Set<string>,
): RoomAd {
  const count = online.size;
  return {
    code,
    open:
      snap.config.isPublic && snap.stage === "waiting" && count < MAX_RACERS,
    name: snap.config.name,
    host: players[snap.host]?.name ?? "",
    players: count,
    // the host counts as ready: starting is their ready button
    ready: new Set([...readyRacers(snap, players, online), snap.host]).size,
    max: MAX_RACERS,
    language: snap.config.language,
    length: snap.config.length,
    mode: snap.config.mode,
  };
}

export type SeenAd = { ad: RoomAd; from: string; seenAt: number };

/** Joinable rooms, fullest first. */
export function liveAds(seen: Iterable<SeenAd>, now: number): RoomAd[] {
  return [...seen]
    .filter(
      (s) => s.ad.open && s.ad.players < s.ad.max && now - s.seenAt < AD_TTL_MS,
    )
    .map((s) => s.ad)
    .sort((a, b) => b.players - a.players || a.code.localeCompare(b.code));
}

// ---- validation of everything that arrives from other peers ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 64): v is string =>
  typeof v === "string" && v.length <= max;
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isLength = (v: unknown): v is QuoteLength =>
  LENGTHS.includes(v as QuoteLength);
const isCode = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Z0-9]{6}$/.test(v);

export function parseConfig(v: unknown): RoomConfig | null {
  if (!isObj(v)) return null;
  if (!isStr(v["name"], 40) || !isStr(v["language"], 40)) return null;
  if (!isLength(v["length"]) || typeof v["isPublic"] !== "boolean") {
    return null;
  }
  // rooms from before race settings existed carry none of them
  const d = DEFAULT_RACE_SETTINGS;
  return {
    name: v["name"],
    language: v["language"],
    length: v["length"],
    isPublic: v["isPublic"],
    mode: v["mode"] === "words" ? "words" : d.mode,
    punctuation:
      typeof v["punctuation"] === "boolean" ? v["punctuation"] : d.punctuation,
    numbers: typeof v["numbers"] === "boolean" ? v["numbers"] : d.numbers,
  };
}

export function parsePlayer(v: unknown): Player | null {
  if (!isObj(v)) return null;
  const { name, raceId, typed, wpm, acc, finishMs, readyRound, syncedTo, seq } =
    v;
  if (!isStr(name, 20) || !isStr(raceId) || !isStr(syncedTo, 128)) return null;
  if (!isNum(typed) || !isNum(wpm) || !isNum(acc) || !isNum(readyRound)) {
    return null;
  }
  if (!isNum(seq) || (finishMs !== null && !isNum(finishMs))) return null;
  return { name, raceId, typed, wpm, acc, finishMs, readyRound, syncedTo, seq };
}

/** Roster relayed by the host: valid entries only, at most a room's worth. */
export function parseRoster(v: unknown): Record<string, Player> {
  const out: Record<string, Player> = {};
  if (!isObj(v)) return out;
  for (const [id, raw] of Object.entries(v).slice(0, MAX_RACERS * 2)) {
    const p = parsePlayer(raw);
    if (p !== null && id.length <= 128) out[id] = p;
  }
  return out;
}

/** Keep the newest copy of each player; never take someone else's word about self. */
export function mergePlayers(
  known: Record<string, Player>,
  incoming: Record<string, Player>,
  self: string,
): Record<string, Player> {
  let next = known;
  for (const [id, p] of Object.entries(incoming)) {
    if (id === self) continue;
    const cur = known[id];
    if (cur !== undefined && cur.seq >= p.seq) continue;
    if (next === known) next = { ...known };
    next[id] = p;
  }
  return next;
}

function parseResult(v: unknown): Result | null {
  if (!isObj(v)) return null;
  const { userId, name, wpm, acc, finishMs } = v;
  if (!isStr(userId, 128) || !isStr(name, 20) || !isNum(wpm) || !isNum(acc)) {
    return null;
  }
  if (finishMs !== null && !isNum(finishMs)) return null;
  return { userId, name, wpm, acc, finishMs };
}

function parseRace(v: unknown): Race | null {
  if (!isObj(v)) return null;
  const { raceId, text, source, startAt, deadline, participants } = v;
  if (!isStr(raceId) || !isStr(text, 2000) || !isStr(source, 300)) return null;
  if (!isNum(startAt) || !isNum(deadline) || !Array.isArray(participants)) {
    return null;
  }
  if (
    participants.length > MAX_RACERS ||
    !participants.every((p) => isStr(p, 128))
  ) {
    return null;
  }
  return {
    raceId,
    text,
    source,
    startAt,
    deadline,
    participants,
  };
}

export function parseSnapshot(v: unknown): Snapshot | null {
  if (!isObj(v)) return null;
  const { host, epoch, version, round, stage, race, results } = v;
  if (!isStr(host, 128) || !isNum(epoch) || !isNum(version) || !isNum(round)) {
    return null;
  }
  if (stage !== "waiting" && stage !== "race" && stage !== "finished") {
    return null;
  }
  const config = parseConfig(v["config"]);
  const parsedRace = race === null ? null : parseRace(race);
  if (config === null || (race !== null && parsedRace === null)) return null;
  if (stage === "race" && parsedRace === null) return null;
  if (!Array.isArray(results) || results.length > MAX_RACERS) return null;
  const parsedResults = results.map(parseResult);
  if (parsedResults.some((r) => r === null)) return null;
  return {
    host,
    epoch,
    version,
    round,
    config,
    stage,
    race: parsedRace,
    results: parsedResults as Result[],
  };
}

export function parseAd(v: unknown): RoomAd | null {
  if (!isObj(v)) return null;
  const { code, open, name, host, players, ready, max, language, length } = v;
  if (!isCode(code) || typeof open !== "boolean" || !isStr(name, 40)) {
    return null;
  }
  if (!isStr(host, 20)) return null;
  if (!isNum(players) || !isNum(ready) || !isNum(max)) return null;
  if (!isStr(language, 40) || !isLength(length)) return null;
  const mode = v["mode"] === "words" ? "words" : "quote";
  return {
    code,
    open,
    name,
    host,
    players,
    ready,
    max,
    language,
    length,
    mode,
  };
}
