import { schnorr, utils } from "@noble/secp256k1";
import { describe, expect, it } from "vitest";

import { mergeAd, readAdEvent, signEvent } from "../../src/ts/race/directory";
import { AD_TTL_MS, liveAds, RoomAd, SeenAd } from "../../src/ts/race/protocol";

const ad = (p: Partial<RoomAd> = {}): RoomAd => ({
  code: "ABC234",
  open: true,
  name: "a's room",
  host: "a",
  players: 1,
  ready: 1,
  max: 8,
  language: "english",
  length: "medium",
  mode: "quote",
  ...p,
});

const event = (
  content: unknown,
  createdSec: number,
  tag = "typotype-rooms-v1",
): Record<string, unknown> => ({
  id: "x",
  pubkey: "p",
  sig: "s",
  kind: 30078,
  created_at: createdSec,
  tags: [["t", tag]],
  content: JSON.stringify(content),
});

describe("room directory events", () => {
  it("signs events that verify under NIP-01", async () => {
    const secret = utils.randomSecretKey();
    const ev = await signEvent(secret, {
      kind: 30078,
      created_at: 1700000000,
      tags: [["t", "typotype-rooms-v1"]],
      content: "{}",
    });
    const serial = JSON.stringify([
      0,
      ev.pubkey,
      ev.created_at,
      ev.kind,
      ev.tags,
      ev.content,
    ]);
    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serial)),
    );
    expect(ev.id).toBe(Buffer.from(hash).toString("hex"));
    expect(
      await schnorr.verifyAsync(
        Buffer.from(ev.sig, "hex"),
        hash,
        Buffer.from(ev.pubkey, "hex"),
      ),
    ).toBe(true);
  });

  it("reads current ads and rejects stale, foreign or broken ones", () => {
    const now = 1_700_000_000_000;
    const sec = now / 1000;
    expect(readAdEvent(event(ad(), sec - 5), now)?.ad.code).toBe("ABC234");
    expect(
      readAdEvent(event(ad(), sec - AD_TTL_MS / 1000 - 1), now),
    ).toBeNull();
    expect(
      readAdEvent(event(ad(), sec + AD_TTL_MS / 1000 + 1), now),
    ).toBeNull();
    expect(readAdEvent(event(ad(), sec, "other-app"), now)).toBeNull();
    expect(
      readAdEvent({ ...event(ad(), sec), content: "{nope" }, now),
    ).toBeNull();
    expect(readAdEvent(event({ code: "../x" }, sec), now)).toBeNull();
    expect(readAdEvent(null, now)).toBeNull();
  });

  it("keeps the newest ad per room, so a close hides it and old copies do not return", () => {
    const seen = new Map<string, SeenAd>();
    expect(mergeAd(seen, ad({ players: 1 }), "k1", 1000)).toBe(true);
    expect(mergeAd(seen, ad({ players: 3 }), "k1", 3000)).toBe(true);
    // the same ad arriving late from another relay
    expect(mergeAd(seen, ad({ players: 1 }), "k1", 1000)).toBe(false);
    expect(liveAds(seen.values(), 4000).map((a) => a.players)).toEqual([3]);
    mergeAd(seen, ad({ open: false }), "k1", 5000);
    expect(liveAds(seen.values(), 6000)).toEqual([]);
    // a new host (other key) reopens the room after a rematch
    mergeAd(seen, ad({ host: "b" }), "k2", 7000);
    expect(liveAds(seen.values(), 8000).map((a) => a.host)).toEqual(["b"]);
    // one ad per code, however many relays sent it
    mergeAd(seen, ad({ code: "ZZZ999" }), "k3", 7000);
    expect(liveAds(seen.values(), 8000)).toHaveLength(2);
  });

  it("drops a room once its heartbeats stop", () => {
    const seen = new Map<string, SeenAd>();
    mergeAd(seen, ad(), "k1", 0);
    expect(liveAds(seen.values(), AD_TTL_MS - 1)).toHaveLength(1);
    expect(liveAds(seen.values(), AD_TTL_MS)).toHaveLength(0);
  });
});
