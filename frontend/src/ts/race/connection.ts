// network side of races: Trystero rooms over public Nostr relays (signaling
// only), then WebRTC data channels between browsers. When two browsers cannot
// connect directly (strict NATs, no TURN), the same messages also go through
// the relays (relay-room.ts), slower but from any network. There is no
// TypoType server, so the site stays static on GitHub Pages.
//
// Plain actions (messages) carry everything. Trystero's makeState is not used
// because it drops records stamped more than 10 s ahead of the receiver's
// clock, which breaks rooms between devices with wrong system clocks.

import { Accessor, createSignal } from "solid-js";
import {
  createUserIdentity,
  exportUserIdentity,
  getRelaySockets,
  importUserIdentity,
  joinRoom,
  type TurnServerConfig,
  type UserIdentity,
} from "trystero";
import { envConfig } from "virtual:env-config";

import { RELAYS } from "./directory";

import {
  ClockSample,
  electHost,
  endRace,
  estimateOffset,
  isNewer,
  LANGUAGES,
  LENGTH_RANGE,
  MAX_RACERS,
  MIN_RACERS,
  newRace,
  mergePlayers,
  parsePlayer,
  parseRoster,
  parseSnapshot,
  plainText,
  raceOver,
  readyRacers,
  rematch,
  RoomConfig,
  Snapshot,
  takeOver,
  WORD_COUNT,
  wordsPassage,
} from "./protocol";
import { makeRoomCode, Player } from "./race-utils";
import { openRelayRoom, RelayMsg } from "./relay-room";

export const APP_ID = "typotype.atuuuuuuu.github.io";
const IDENTITY_KEY = "typotypeRaceIdentity";
// time a vanished host gets to come back before someone else takes over
const HOST_GRACE_MS = 3000;
const RESYNC_MS = 20_000;
const SNAP_HEARTBEAT_MS = 3000;
const PLAYER_HEARTBEAT_MS = 3000;
const CLOCK_SAMPLES = 6;
// relay-only players count as gone after this long without a message
const RELAY_TIMEOUT_MS = 10_000;
// shortest gap between two progress updates over the relays (rate limits)
const RELAY_PLAYER_GAP_MS = 1000;

const quiet = (p: Promise<unknown>): void => {
  // sends fail when a peer drops mid-send; the heartbeats repair state
  p.catch(() => undefined);
};

let identity: Promise<UserIdentity> | undefined;

/**
 * TURN servers from the build (TURN_SERVERS, a JSON array of RTCIceServer).
 * Without one, two players behind strict NATs (many mobile and office
 * networks) cannot connect: STUN alone only finds direct routes.
 */
function turnServers(): TurnServerConfig[] | undefined {
  if (envConfig.turnServers === "") return undefined;
  try {
    const parsed = JSON.parse(envConfig.turnServers) as TurnServerConfig[];
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    console.warn("[race] TURN_SERVERS is not valid JSON; ignoring it");
    return undefined;
  }
}

export const hasTurn = turnServers() !== undefined;

/** One identity per tab: a reload rejoins as the same racer, another tab is another racer. */
async function tabIdentity(): Promise<UserIdentity> {
  identity ??= (async () => {
    const saved = sessionStorage.getItem(IDENTITY_KEY);
    if (saved !== null) {
      try {
        return await importUserIdentity(saved);
      } catch {
        // corrupt: make a new one
      }
    }
    const fresh = await createUserIdentity();
    sessionStorage.setItem(IDENTITY_KEY, exportUserIdentity(fresh));
    return fresh;
  })();
  return identity;
}

export async function pickPassage(
  config: RoomConfig,
): Promise<{ text: string; source: string }> {
  const language = (LANGUAGES as readonly string[]).includes(config.language)
    ? config.language
    : "english";
  if (config.mode === "words") {
    try {
      const res = await fetch(`/languages/${language}.json`);
      const data = (await res.json()) as { words: string[] };
      // single words only, so a passage has the word count it promises
      const list = data.words.filter((w) => w !== "" && !w.includes(" "));
      if (list.length > 0) {
        return {
          text: wordsPassage(list, WORD_COUNT[config.length], config),
          source: `${language} words`,
        };
      }
    } catch {
      // fall through to a quote
    }
  }
  const [min, max] = LENGTH_RANGE[config.length];
  const fit = (q: {
    text: string;
    source: string;
  }): { text: string; source: string } =>
    config.punctuation ? q : { text: plainText(q.text), source: q.source };
  try {
    const res = await fetch(`/quotes/${language}.json`);
    const data = (await res.json()) as {
      quotes: { text: string; source: string; length: number }[];
    };
    const pool = data.quotes.filter((q) => q.length >= min && q.length <= max);
    const from = pool.length > 0 ? pool : data.quotes;
    const q = from[Math.floor(Math.random() * from.length)];
    if (q !== undefined) return fit({ text: q.text, source: q.source });
  } catch {
    // fall through to the built-in text
  }
  return fit({
    text: "The quick brown fox jumps over the lazy dog while the monkey types every word as fast as it can.",
    source: "TypoType",
  });
}

export type Progress = Pick<
  Player,
  "raceId" | "typed" | "wpm" | "acc" | "finishMs"
>;

export type JoinState = {
  // signaling relays this tab is connected to
  relays: number;
  // browsers in this room we have a WebRTC connection to
  peers: number;
  // someone answered but the WebRTC connection could not be made
  connectFailed: boolean;
  full: boolean;
  elapsedMs: number;
};

export type RaceRoom = {
  selfId: Accessor<string>;
  snap: Accessor<Snapshot | null>;
  // everyone heard from this session, including people who left
  players: Accessor<Record<string, Player>>;
  // user ids connected to this tab now, self included
  online: Accessor<Set<string>>;
  // online plus people only the host can reach: who is in the room
  present: Accessor<Set<string>>;
  // host clock minus local clock; null until measured
  offset: Accessor<number | null>;
  // how far joining got, until the room state arrives
  join: Accessor<JoinState>;
  setReady: (ready: boolean) => void;
  setConfig: (config: RoomConfig) => void;
  start: () => Promise<void>;
  nextRace: () => void;
  progress: (p: Progress) => void;
  leave: () => void;
};

export function joinRaceRoom(
  code: string,
  name: string,
  create: RoomConfig | null,
): RaceRoom {
  // the room code is the whole room identity: the list, links and codes all
  // lead here
  const room = joinRoom(
    {
      appId: APP_ID,
      identity: tabIdentity,
      maxUsers: MAX_RACERS,
      relayConfig: { urls: RELAYS },
      turnConfig: turnServers(),
    },
    `race-v3-${code}`,
  );
  const snapAction = room.makeAction<Snapshot>("snap");
  const playerAction = room.makeAction<Player>("player");
  // the host repeats everyone's state, so racers whose browsers could not
  // connect to each other directly still see each other
  const rosterAction = room.makeAction<Record<string, Player>>("roster");
  const clockAction = room.makeAction<number, number>("clock", {
    kind: "request",
  });

  const [selfId, setSelfId] = createSignal("");
  const [snap, setSnap] = createSignal<Snapshot | null>(null);
  const [players, setPlayers] = createSignal<Record<string, Player>>({});
  // users with a WebRTC connection to this tab, self included
  const [rtcOnline, setRtcOnline] = createSignal(new Set<string>());
  // users heard through the relays lately, by last message time
  const relaySeen = new Map<string, number>();
  const [relayOnline, setRelayOnline] = createSignal(new Set<string>());
  const online = (): Set<string> => {
    const extra = [...relayOnline()].filter((id) => !rtcOnline().has(id));
    return extra.length === 0
      ? rtcOnline()
      : new Set([...rtcOnline(), ...extra]);
  };
  // someone is reachable only through the relays: send progress there too
  const relayNeeded = (): boolean =>
    [...relayOnline()].some((id) => !rtcOnline().has(id));
  const [offsets, setOffsets] = createSignal<Record<string, number>>({});
  const joinedAt = Date.now();
  const [join, setJoin] = createSignal<JoinState>({
    relays: 0,
    peers: 0,
    connectFailed: false,
    full: false,
    elapsedMs: 0,
  });
  let connectFailed = false;
  let full = false;
  // who the host can reach, from its last roster
  const [viaHost, setViaHost] = createSignal(new Set<string>());
  let lastRoster = "";
  let lastRosterSent = 0;

  let me: Player = {
    name,
    raceId: "",
    typed: 0,
    wpm: 0,
    acc: 100,
    finishMs: null,
    readyRound: -1,
    syncedTo: "",
    seq: Date.now(),
  };
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  let relayTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPlayerSent = 0;
  let lastRelayPlayer = 0;
  let lastSnapSent = 0;
  let hostMissingSince: number | null = null;
  let syncing = false;
  let lastSync = { host: "", at: 0 };

  const setMe = (patch: Partial<Player>, urgent = false): void => {
    me = { ...me, ...patch, seq: Math.max(me.seq + 1, Date.now()) };
    const self = selfId();
    if (self !== "") setPlayers((all) => ({ ...all, [self]: me }));
    // progress goes out at most every 100 ms; the last update always goes out
    clearTimeout(sendTimer);
    const wait = urgent ? 0 : Math.max(0, lastPlayerSent + 100 - Date.now());
    sendTimer = setTimeout(() => {
      lastPlayerSent = Date.now();
      quiet(playerAction.send(me));
    }, wait);
    if (urgent || relayNeeded()) {
      clearTimeout(relayTimer);
      const gap = urgent ? 0 : RELAY_PLAYER_GAP_MS;
      relayTimer = setTimeout(
        relayPlayer,
        Math.max(0, lastRelayPlayer + gap - Date.now()),
      );
    }
  };

  const relayPlayer = (): void => {
    const self = selfId();
    if (self === "") return;
    lastRelayPlayer = Date.now();
    relay.send(self, "player", me);
  };

  const publish = (next: Snapshot): void => {
    setSnap(next);
    lastSnapSent = Date.now();
    quiet(snapAction.send(next));
    if (selfId() !== "") relay.send(selfId(), "snap", next);
  };

  const setOnlineUser = (userId: string, here: boolean): void => {
    setRtcOnline((prev) => {
      const next = new Set(prev);
      if (here) next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  const onSnap = (raw: unknown): void => {
    const s = parseSnapshot(raw);
    if (s !== null && isNewer(snap(), s)) setSnap(s);
  };
  const onPlayer = (raw: unknown, userId: string): void => {
    const p = parsePlayer(raw);
    if (p !== null) {
      setPlayers((all) => mergePlayers(all, { [userId]: p }, selfId()));
    }
  };
  snapAction.onMessage(onSnap);
  playerAction.onMessage((raw, ctx) => onPlayer(raw, ctx.userId));

  // clock requests sent through the relays, by their t0
  const relayClock = new Map<number, (hostNow: number) => void>();
  const onRelay = (m: RelayMsg): void => {
    if (m.a === "bye") {
      relaySeen.delete(m.from);
      pruneRelay();
      return;
    }
    const isNew = !relaySeen.has(m.from);
    relaySeen.set(m.from, Date.now());
    if (isNew) {
      pruneRelay();
      // a newcomer heard only through the relays gets the room at once
      const s = snap();
      if (s !== null && s.host === selfId()) relay.send(selfId(), "snap", s);
      relayPlayer();
    }
    if (m.a === "snap") {
      onSnap(m.d);
    } else if (m.a === "player") {
      onPlayer(m.d, m.from);
    } else if (m.a === "clock" && typeof m.d === "number") {
      relay.send(selfId(), "clockr", { t0: m.d, hostNow: Date.now() }, m.from);
    } else if (m.a === "clockr" && typeof m.d === "object" && m.d !== null) {
      const { t0, hostNow } = m.d as { t0?: unknown; hostNow?: unknown };
      if (typeof t0 === "number" && typeof hostNow === "number") {
        relayClock.get(t0)?.(hostNow);
        relayClock.delete(t0);
      }
    }
  };
  const relay = openRelayRoom(code, selfId, onRelay);
  const pruneRelay = (): void => {
    const now = Date.now();
    for (const [id, at] of relaySeen) {
      if (now - at > RELAY_TIMEOUT_MS) relaySeen.delete(id);
    }
    const prev = relayOnline();
    if (
      prev.size !== relaySeen.size ||
      [...prev].some((id) => !relaySeen.has(id))
    ) {
      setRelayOnline(new Set(relaySeen.keys()));
    }
  };
  const relayClockRequest = async (host: string, t0: number): Promise<number> =>
    new Promise((resolve, reject) => {
      relayClock.set(t0, resolve);
      relay.send(selfId(), "clock", t0, host);
      setTimeout(() => {
        if (relayClock.delete(t0)) reject(new Error("timeout"));
      }, 3000);
    });
  rosterAction.onMessage((raw, ctx) => {
    if (ctx.userId !== snap()?.host) return;
    const roster = parseRoster(raw);
    setPlayers((all) => mergePlayers(all, roster, selfId()));
    setViaHost(new Set(Object.keys(roster)));
  });
  clockAction.onRequest(() => Date.now());

  room.onUserJoin(
    ({ userId, peerId }) => {
      setOnlineUser(userId, true);
      // everyone who knows the room state tells newcomers, so a room survives
      // its host leaving
      quiet(playerAction.send(me, { target: peerId }));
      const s = snap();
      if (s !== null) quiet(snapAction.send(s, { target: peerId }));
    },
    { replay: true },
  );
  room.onUserLeave(({ userId }) => setOnlineUser(userId, false));
  room.onError((e) => {
    console.warn(`[race] room ${code}: ${e.code}: ${e.message}`);
    if (e.code === "room-full") full = true;
    if (
      e.code === "peer-connect-failed" ||
      e.code === "handshake-failed" ||
      e.code === "decrypt-failed"
    ) {
      connectFailed = true;
    }
  });

  const syncClock = async (host: string): Promise<void> => {
    // straight to the host when connected, else through the relays
    const peerId = room.getUsers()[host]?.peerIds[0];
    if (peerId === undefined && !relaySeen.has(host)) return;
    syncing = true;
    const samples: ClockSample[] = [];
    for (let i = 0; i < CLOCK_SAMPLES; i++) {
      const t0 = Date.now();
      try {
        const hostNow =
          peerId !== undefined
            ? await clockAction.request(t0, { target: peerId, timeoutMs: 2000 })
            : await relayClockRequest(host, t0);
        samples.push({ t0, hostNow, t1: Date.now() });
      } catch {
        // lost sample; the others still count
      }
    }
    syncing = false;
    const est = estimateOffset(samples);
    if (est === null) return;
    setOffsets((o) => ({ ...o, [host]: est.offset }));
    lastSync = { host, at: Date.now() };
    if (snap()?.host === host) setMe({ syncedTo: host }, true);
  };

  const tick = (): void => {
    const self = selfId();
    if (self === "") return;
    pruneRelay();
    // relay heartbeat, so relay-only players keep seeing this tab
    if (Date.now() - lastRelayPlayer > PLAYER_HEARTBEAT_MS) relayPlayer();
    const s = snap();
    if (s === null) {
      // still joining: report each stage instead of guessing the room is gone
      const peers = online().size - 1;
      if (peers > 0) connectFailed = false;
      const relays = Math.max(
        relay.open(),
        Object.entries(getRelaySockets()).filter(
          ([url, ws]) =>
            RELAYS.some((r) => url.startsWith(r)) && ws.readyState === 1,
        ).length,
      );
      setJoin({
        relays,
        peers,
        connectFailed,
        full,
        elapsedMs: Date.now() - joinedAt,
      });
      return;
    }

    if (s.host !== self && !online().has(s.host)) {
      hostMissingSince ??= Date.now();
      // the lowest id among the people still here takes over
      if (
        Date.now() - hostMissingSince > HOST_GRACE_MS &&
        electHost(online()) === self
      ) {
        publish(takeOver(s, self, offsets()[s.host] ?? 0));
      }
      return;
    }
    hostMissingSince = null;

    if (s.host === self) {
      if (me.syncedTo !== self) setMe({ syncedTo: self }, true);
      if (raceOver(s, players(), online(), Date.now())) {
        publish(endRace(s, players()));
      } else if (Date.now() - lastSnapSent > SNAP_HEARTBEAT_MS) {
        publish(s);
      }
      const all = players();
      const roster: Record<string, Player> = {};
      for (const id of online()) {
        if (all[id] !== undefined) roster[id] = all[id];
      }
      const json = JSON.stringify(roster);
      if (
        json !== lastRoster ||
        Date.now() - lastRosterSent > SNAP_HEARTBEAT_MS
      ) {
        lastRoster = json;
        lastRosterSent = Date.now();
        quiet(rosterAction.send(roster));
      }
    } else if (
      !syncing &&
      (lastSync.host !== s.host || Date.now() - lastSync.at > RESYNC_MS)
    ) {
      void syncClock(s.host);
    }
    if (Date.now() - lastPlayerSent > PLAYER_HEARTBEAT_MS) setMe({});
  };
  const timer = setInterval(tick, 200);
  const leave = (): void => {
    window.removeEventListener("pagehide", leave);
    clearInterval(timer);
    clearTimeout(sendTimer);
    clearTimeout(relayTimer);
    quiet(room.leave());
    if (selfId() !== "") relay.send(selfId(), "bye", null);
    // give the bye a moment to leave
    setTimeout(relay.close, 500);
  };
  // a closed tab leaves at once, so a new host takes over without a timeout
  window.addEventListener("pagehide", leave);

  void room.getSelf().then((self) => {
    setSelfId(self.userId);
    setOnlineUser(self.userId, true);
    setMe({}, true);
    if (create !== null && snap() === null) {
      publish({
        host: self.userId,
        epoch: 0,
        version: 0,
        round: 0,
        config: create,
        stage: "waiting",
        race: null,
        results: [],
      });
    }
  });

  const asHost = (): Snapshot | null => {
    const s = snap();
    return s !== null && s.host === selfId() ? s : null;
  };

  return {
    selfId,
    snap,
    players,
    online,
    present: () => {
      const s = snap();
      if (s === null || s.host === selfId()) return online();
      return new Set([...online(), ...viaHost()]);
    },
    offset: () => {
      const s = snap();
      if (s === null) return null;
      if (s.host === selfId()) return 0;
      return offsets()[s.host] ?? null;
    },
    join,
    setReady: (ready) => {
      const s = snap();
      if (s?.stage !== "waiting") return;
      setMe({ readyRound: ready ? s.round : -1 }, true);
    },
    setConfig: (config) => {
      const s = asHost();
      if (s?.stage !== "waiting") return;
      publish({ ...s, version: s.version + 1, config });
    },
    start: async () => {
      const before = asHost();
      if (before?.stage !== "waiting") return;
      // the host races too
      setMe({ readyRound: before.round }, true);
      const passage = await pickPassage(before.config);
      const s = asHost();
      if (s?.stage !== "waiting") return;
      const racers = readyRacers(s, players(), online());
      if (racers.length < MIN_RACERS) return;
      publish(
        newRace(s, racers, { raceId: makeRoomCode(), ...passage }, Date.now()),
      );
    },
    nextRace: () => {
      const s = asHost();
      if (s?.stage !== "finished") return;
      publish(rematch(s));
    },
    progress: (p) => setMe(p, p.finishMs !== null),
    leave,
  };
}
