// network side of races: Trystero rooms over public Nostr relays (signaling
// only), then WebRTC data channels between browsers. There is no TypoType
// server, so the site stays static on GitHub Pages.
//
// Plain actions (messages) carry everything. Trystero's makeState is not used
// because it drops records stamped more than 10 s ahead of the receiver's
// clock, which breaks rooms between devices with wrong system clocks.

import { Accessor, createSignal } from "solid-js";
import {
  createUserIdentity,
  exportUserIdentity,
  importUserIdentity,
  joinRoom,
  type UserIdentity,
} from "trystero";

import {
  AD_INTERVAL_MS,
  ClockSample,
  electHost,
  endRace,
  estimateOffset,
  isNewer,
  LANGUAGES,
  LENGTH_RANGE,
  liveAds,
  MAX_RACERS,
  MIN_RACERS,
  newRace,
  parseAd,
  mergePlayers,
  parsePlayer,
  parseRoster,
  parseSnapshot,
  raceOver,
  readyRacers,
  rematch,
  RoomAd,
  RoomConfig,
  SeenAd,
  Snapshot,
  takeOver,
} from "./protocol";
import { makeRoomCode, Player } from "./race-utils";

export const APP_ID = "typotype.atuuuuuuu.github.io";
const LOBBY_ROOM = "public-lobby-v2";
const IDENTITY_KEY = "typotypeRaceIdentity";
// a joiner with no snapshot by then is in a room nobody hosts
const JOIN_TIMEOUT_MS = 15_000;
// time a vanished host gets to come back before someone else takes over
const HOST_GRACE_MS = 3000;
const RESYNC_MS = 20_000;
const SNAP_HEARTBEAT_MS = 3000;
const PLAYER_HEARTBEAT_MS = 3000;
const CLOCK_SAMPLES = 6;

const quiet = (p: Promise<unknown>): void => {
  // sends fail when a peer drops mid-send; the heartbeats repair state
  p.catch(() => undefined);
};

let identity: Promise<UserIdentity> | undefined;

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
  const [min, max] = LENGTH_RANGE[config.length];
  try {
    const res = await fetch(`/quotes/${language}.json`);
    const data = (await res.json()) as {
      quotes: { text: string; source: string; length: number }[];
    };
    const pool = data.quotes.filter((q) => q.length >= min && q.length <= max);
    const from = pool.length > 0 ? pool : data.quotes;
    const q = from[Math.floor(Math.random() * from.length)];
    if (q !== undefined) return { text: q.text, source: q.source };
  } catch {
    // fall through to the built-in text
  }
  return {
    text: "The quick brown fox jumps over the lazy dog while the monkey types every word as fast as it can.",
    source: "TypoType",
  };
}

export type Lobby = {
  ads: Accessor<RoomAd[]>;
  // other people on the race page right now
  people: Accessor<number>;
  advertise: (ad: RoomAd | null) => void;
  leave: () => void;
};

/**
 * Everyone on the race page joins one well-known room. Hosts of public rooms
 * repeat a small ad there; viewers keep ads they heard recently.
 */
export function joinLobby(): Lobby {
  const room = joinRoom({ appId: APP_ID, identity: tabIdentity }, LOBBY_ROOM);
  const adAction = room.makeAction<RoomAd>("ad");
  const seen = new Map<string, SeenAd>();
  const [ads, setAds] = createSignal<RoomAd[]>([]);
  const [people, setPeople] = createSignal(0);
  let mine: RoomAd | null = null;

  const refresh = (): void => {
    setAds(liveAds(seen.values(), Date.now()));
  };

  adAction.onMessage((raw, ctx) => {
    const ad = parseAd(raw);
    if (ad === null) return;
    if (ad.open) {
      seen.set(ad.code, { ad, from: ctx.userId, seenAt: Date.now() });
    } else {
      seen.delete(ad.code);
    }
    refresh();
  });
  const users = new Set<string>();
  room.onUserJoin(
    ({ userId, peerId }) => {
      users.add(userId);
      setPeople(users.size);
      if (mine?.open === true) quiet(adAction.send(mine, { target: peerId }));
    },
    { replay: true },
  );
  room.onUserLeave(({ userId }) => {
    users.delete(userId);
    setPeople(users.size);
    for (const [code, s] of seen) {
      if (s.from === userId) seen.delete(code);
    }
    refresh();
  });

  const prune = setInterval(refresh, 1000);
  const repeat = setInterval(() => {
    if (mine?.open === true) quiet(adAction.send(mine));
  }, AD_INTERVAL_MS);
  // a closed tab says goodbye instead of waiting for peers to time out
  const onHide = (): void => leave();
  window.addEventListener("pagehide", onHide);
  const leave = (): void => {
    window.removeEventListener("pagehide", onHide);
    clearInterval(prune);
    clearInterval(repeat);
    if (mine?.open === true) quiet(adAction.send({ ...mine, open: false }));
    quiet(room.leave());
  };

  return {
    ads,
    people,
    advertise: (ad) => {
      if (JSON.stringify(ad) === JSON.stringify(mine)) return;
      if (ad === null && mine?.open === true) {
        quiet(adAction.send({ ...mine, open: false }));
      }
      mine = ad;
      if (ad !== null) quiet(adAction.send(ad));
    },
    leave,
  };
}

export type Progress = Pick<
  Player,
  "raceId" | "typed" | "wpm" | "acc" | "finishMs"
>;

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
  error: Accessor<string | null>;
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
  const room = joinRoom(
    { appId: APP_ID, identity: tabIdentity, maxUsers: MAX_RACERS },
    `race-v2-${code}`,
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
  const [online, setOnline] = createSignal(new Set<string>());
  const [offsets, setOffsets] = createSignal<Record<string, number>>({});
  const [error, setError] = createSignal<string | null>(null);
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
  let lastPlayerSent = 0;
  let lastSnapSent = 0;
  let hostMissingSince: number | null = null;
  let syncing = false;
  let lastSync = { host: "", at: 0 };
  const joinedAt = Date.now();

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
  };

  const publish = (next: Snapshot): void => {
    setSnap(next);
    lastSnapSent = Date.now();
    quiet(snapAction.send(next));
  };

  const setOnlineUser = (userId: string, here: boolean): void => {
    setOnline((prev) => {
      const next = new Set(prev);
      if (here) next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  snapAction.onMessage((raw) => {
    const s = parseSnapshot(raw);
    if (s !== null && isNewer(snap(), s)) setSnap(s);
  });
  playerAction.onMessage((raw, ctx) => {
    const p = parsePlayer(raw);
    if (p !== null) {
      setPlayers((all) => mergePlayers(all, { [ctx.userId]: p }, selfId()));
    }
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
    if (snap() !== null) return;
    if (e.code === "room-full") setError("This room is full.");
    if (e.code === "relay-failed") {
      setError(
        "Could not reach the matchmaking relays. Check your connection.",
      );
    }
  });

  const syncClock = async (host: string): Promise<void> => {
    const peerId = room.getUsers()[host]?.peerIds[0];
    if (peerId === undefined) return;
    syncing = true;
    const samples: ClockSample[] = [];
    for (let i = 0; i < CLOCK_SAMPLES; i++) {
      const t0 = Date.now();
      try {
        const hostNow = await clockAction.request(t0, {
          target: peerId,
          timeoutMs: 2000,
        });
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
    const s = snap();
    if (s === null) {
      if (Date.now() - joinedAt > JOIN_TIMEOUT_MS && error() === null) {
        setError("Nobody is in this room. It may have closed.");
      }
      return;
    }
    if (error() !== null) setError(null);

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
    quiet(room.leave());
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
    error,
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
