// public room directory on Nostr relays, separate from the race connections.
//
// Room ads go straight to relays over WebSocket as signed, replaceable events
// (kind 30078, one per room code). Viewers subscribe to a shared tag and get
// stored ads at once plus live updates. This works whatever the network: a
// WebRTC connection between viewer and host is not needed to see a room.
// Seeing a room is still no proof its host can be reached; joining is.

import { schnorr, utils } from "@noble/secp256k1";
import { Accessor, createSignal } from "solid-js";

import { AD_TTL_MS, liveAds, parseAd, RoomAd, SeenAd } from "./protocol";

// checked for accepting both stored kind 30078 events and live ephemeral
// events (Trystero's signaling) from new keys; also used by race rooms
export const RELAYS = [
  "wss://nos.lol",
  "wss://relay.primal.net",
  "wss://nostr.mom",
  "wss://relay.snort.social",
  "wss://nostrelay.circum.space",
  "wss://nostr.overmind.lol",
  "wss://bucket.coracle.social",
];

const KIND = 30078;
const TAG = "typotype-rooms-v1";
export const HEARTBEAT_MS = 10_000;
// shortest gap between two ads of one room, to stay under relay rate limits
const MIN_GAP_MS = 1500;

export type NostrEvent = {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export async function signEvent(
  secret: Uint8Array,
  ev: Omit<NostrEvent, "id" | "sig" | "pubkey">,
): Promise<NostrEvent> {
  const pubkey = toHex(schnorr.getPublicKey(secret));
  const serial = JSON.stringify([
    0,
    pubkey,
    ev.created_at,
    ev.kind,
    ev.tags,
    ev.content,
  ]);
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serial)),
  );
  const id = toHex(hash);
  const sig = toHex(await schnorr.signAsync(fromHex(id), secret));
  return { ...ev, pubkey, id, sig };
}

/** An ad event's room, if the event is a valid, current TypoType ad. */
export function readAdEvent(
  ev: unknown,
  nowMs: number,
): { ad: RoomAd; createdMs: number } | null {
  if (typeof ev !== "object" || ev === null) return null;
  const e = ev as Partial<NostrEvent>;
  if (e.kind !== KIND || typeof e.created_at !== "number") return null;
  if (
    !Array.isArray(e.tags) ||
    !e.tags.some((t) => t[0] === "t" && t[1] === TAG)
  ) {
    return null;
  }
  const createdMs = e.created_at * 1000;
  // stale, or from a clock far in the future
  if (nowMs - createdMs > AD_TTL_MS || createdMs - nowMs > AD_TTL_MS) {
    return null;
  }
  try {
    const ad = parseAd(JSON.parse(e.content ?? ""));
    return ad === null ? null : { ad, createdMs };
  } catch {
    return null;
  }
}

/** Newest ad per room code wins, closed ones included, so a close hides the room. */
export function mergeAd(
  seen: Map<string, SeenAd>,
  ad: RoomAd,
  from: string,
  createdMs: number,
): boolean {
  const cur = seen.get(ad.code);
  if (cur !== undefined && cur.seenAt >= createdMs) return false;
  seen.set(ad.code, { ad, from, seenAt: createdMs });
  return true;
}

export type RelayPool = {
  send: (ev: NostrEvent) => void;
  // relays with an open connection
  open: () => number;
  close: () => void;
};

/** One WebSocket per relay with reconnects, subscribed to one filter. */
export function openRelayPool(
  subId: string,
  filter: Record<string, unknown>,
  onEvent: (ev: NostrEvent) => void,
  onOpen: (ws: WebSocket) => void = () => undefined,
  onCount: (open: number) => void = () => undefined,
): RelayPool {
  const sockets = new Map<string, WebSocket>();
  let closed = false;
  const open = (): number =>
    [...sockets.values()].filter((s) => s.readyState === 1).length;

  const connect = (url: string, attempt = 0): void => {
    if (closed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      console.warn(`[race] relay ${url} failed`, e);
      return;
    }
    sockets.set(url, ws);
    ws.onopen = () => {
      attempt = 0;
      onCount(open());
      ws.send(JSON.stringify(["REQ", subId, filter]));
      onOpen(ws);
    };
    ws.onmessage = (m) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      if (msg[0] === "EVENT") {
        onEvent(msg[2] as NostrEvent);
      } else if (msg[0] === "OK" && msg[2] === false) {
        console.warn(`[race] relay ${url} refused ${subId} event: ${msg[3]}`);
      }
    };
    ws.onclose = () => {
      onCount(open());
      if (closed || sockets.get(url) !== ws) return;
      // back off up to 30 s
      setTimeout(
        () => connect(url, attempt + 1),
        Math.min(30_000, 2000 * 2 ** attempt),
      );
    };
    ws.onerror = () => ws.close();
  };
  for (const url of RELAYS) connect(url);

  return {
    send: (ev) => {
      const data = JSON.stringify(["EVENT", ev]);
      for (const s of sockets.values()) if (s.readyState === 1) s.send(data);
    },
    open,
    close: () => {
      closed = true;
      for (const s of sockets.values()) s.close();
      sockets.clear();
    },
  };
}

export type Directory = {
  ads: Accessor<RoomAd[]>;
  // relays with an open connection
  relays: Accessor<number>;
  find: (code: string) => RoomAd | undefined;
  publish: (ad: RoomAd | null) => void;
  close: () => void;
};

export function openDirectory(): Directory {
  // one key per page; it only signs room ads
  const secret = utils.randomSecretKey();
  const seen = new Map<string, SeenAd>();
  const [ads, setAds] = createSignal<RoomAd[]>([]);
  const [relays, setRelays] = createSignal(0);
  let closed = false;
  let mine: RoomAd | null = null;
  // what the caller last asked for, so repeats send nothing
  let lastJson = "null";
  let lastEvent: NostrEvent | null = null;
  let lastSent = 0;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;

  const refresh = (): void => {
    setAds(liveAds(seen.values(), Date.now()));
  };
  const since = Math.floor((Date.now() - AD_TTL_MS) / 1000);
  const pool = openRelayPool(
    "directory",
    { kinds: [KIND], "#t": [TAG], since },
    (ev) => {
      const read = readAdEvent(ev, Date.now());
      if (read !== null && mergeAd(seen, read.ad, ev.pubkey, read.createdMs)) {
        refresh();
      }
    },
    (ws) => {
      // a relay that came back late still gets our current ad
      if (lastEvent !== null) ws.send(JSON.stringify(["EVENT", lastEvent]));
    },
    setRelays,
  );

  const sendAd = async (): Promise<void> => {
    if (mine === null) return;
    const now = Math.floor(Date.now() / 1000);
    const ev = await signEvent(secret, {
      kind: KIND,
      created_at: now,
      tags: [
        ["d", `typotype-room-${mine.code}`],
        ["t", TAG],
        // NIP-40: relays may drop it after this
        ["expiration", String(now + Math.ceil(AD_TTL_MS / 1000) * 2)],
      ],
      content: JSON.stringify(mine),
    });
    lastEvent = ev;
    lastSent = Date.now();
    pool.send(ev);
    // show our own room in our own list right away
    mergeAd(seen, mine, ev.pubkey, now * 1000);
    refresh();
    if (!mine.open) mine = null;
  };
  const schedule = (): void => {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(
      () => void sendAd(),
      Math.max(0, lastSent + MIN_GAP_MS - Date.now()),
    );
  };

  const prune = setInterval(refresh, 1000);
  const heartbeat = setInterval(() => {
    if (mine?.open === true) void sendAd();
  }, HEARTBEAT_MS);

  const close = (): void => {
    if (closed) return;
    // last words: mark our room closed so viewers drop it now
    if (mine?.open === true) {
      mine = { ...mine, open: false };
      void sendAd();
    }
    closed = true;
    window.removeEventListener("pagehide", close);
    clearInterval(prune);
    clearInterval(heartbeat);
    clearTimeout(sendTimer);
    // give the close ad a moment to leave
    setTimeout(pool.close, 500);
  };
  window.addEventListener("pagehide", close);

  return {
    ads,
    relays,
    find: (code) =>
      liveAds(seen.values(), Date.now()).find((a) => a.code === code),
    publish: (ad) => {
      const json = JSON.stringify(ad);
      if (json === lastJson) return;
      lastJson = json;
      const was = mine;
      if (ad === null) {
        if (was?.open !== true) {
          mine = null;
          return;
        }
        mine = { ...was, open: false };
      } else {
        mine = ad;
      }
      schedule();
    },
    close,
  };
}
