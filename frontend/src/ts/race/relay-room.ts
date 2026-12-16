// race messages over Nostr relays, for players whose browsers cannot open a
// WebRTC connection to each other (strict NATs and no TURN server). Every
// player sends to and reads from the same relays, so this works from any
// network that can open a WebSocket. It is slower than WebRTC, so the caller
// sends less over it; repeats are harmless because snapshots and players merge
// by version and seq.
//
// shortcut: the sender id inside a message is not authenticated (anyone who
// knows the room code could pose as a racer); sign with the Trystero identity
// if cheating ever matters.

import { utils } from "@noble/secp256k1";

import { NostrEvent, openRelayPool, signEvent } from "./directory";

// ephemeral range: relays pass it to live subscribers and do not store it
export const RACE_KIND = 21078;

export type RelayMsg = { from: string; to?: string; a: string; d: unknown };

export const raceTag = (code: string): string => `typotype-race-${code}`;

/** A relay event's race message, if it is for this room and this tab. */
export function readRaceEvent(
  ev: unknown,
  tag: string,
  selfId: string,
): RelayMsg | null {
  if (typeof ev !== "object" || ev === null) return null;
  const e = ev as Partial<NostrEvent>;
  if (e.kind !== RACE_KIND || typeof e.content !== "string") return null;
  if (
    !Array.isArray(e.tags) ||
    !e.tags.some((t) => t[0] === "t" && t[1] === tag)
  ) {
    return null;
  }
  let m: unknown;
  try {
    m = JSON.parse(e.content);
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  const { from, to, a, d } = m as Partial<RelayMsg>;
  if (typeof from !== "string" || from === "" || typeof a !== "string") {
    return null;
  }
  if (from === selfId) return null;
  if (to !== undefined && to !== selfId) return null;
  return to === undefined ? { from, a, d } : { from, to, a, d };
}

export type RelayRoom = {
  send: (from: string, a: string, d: unknown, to?: string) => void;
  // relays with an open connection
  open: () => number;
  close: () => void;
};

export function openRelayRoom(
  code: string,
  selfId: () => string,
  onMessage: (m: RelayMsg) => void,
): RelayRoom {
  // one key per tab; it only signs race messages
  const secret = utils.randomSecretKey();
  const tag = raceTag(code);
  // each relay repeats each event, so keep the ids already handled
  let seen = new Set<string>();
  const pool = openRelayPool(
    "race",
    {
      kinds: [RACE_KIND],
      "#t": [tag],
      since: Math.floor(Date.now() / 1000) - 30,
    },
    (ev) => {
      const self = selfId();
      if (self === "" || typeof ev?.id !== "string" || seen.has(ev.id)) return;
      if (seen.size > 2000) seen = new Set();
      seen.add(ev.id);
      const m = readRaceEvent(ev, tag, self);
      if (m !== null) onMessage(m);
    },
  );
  return {
    send: (from, a, d, to) => {
      void signEvent(secret, {
        kind: RACE_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["t", tag]],
        content: JSON.stringify(
          to === undefined ? { from, a, d } : { from, to, a, d },
        ),
      }).then(pool.send);
    },
    open: pool.open,
    close: pool.close,
  };
}
