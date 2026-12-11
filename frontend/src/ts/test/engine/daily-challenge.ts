import { createSignal } from "solid-js";
import { z } from "zod";
import { LocalStorageWithSchema } from "../../utils/local-storage-with-schema";
import { getLanguage } from "../../utils/json-data";
import * as MissedMode from "./missed-mode";

// one shared test per UTC day: same 30 words for everyone, picked from the
// date, so players can compare scores without a server

export const WORD_COUNT = 30;

export function todayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function seedFrom(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32: small, fast, same sequence on every browser
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function wordsFor(key: string, list: string[]): string[] {
  const random = rng(seedFrom(key));
  const out: string[] = [];
  for (let i = 0; i < WORD_COUNT && list.length > 0; i++) {
    out.push(list[Math.floor(random() * list.length)] as string);
  }
  return out;
}

const DailySchema = z.record(
  z.string(),
  z.object({ wpm: z.number(), acc: z.number() }),
);

const dailyLS = new LocalStorageWithSchema({
  key: "dailyChallenge",
  schema: DailySchema,
  fallback: {},
});

const [results, setResults] = createSignal(dailyLS.get());
export { results };

/** Keeps the best score of the day. */
export function record(wpm: number, acc: number, key = todayKey()): void {
  const all = results();
  const prev = all[key];
  if (prev !== undefined && prev.wpm >= wpm) return;
  const next = { ...all, [key]: { wpm, acc } };
  dailyLS.set(next);
  setResults(next);
}

/** Days in a row (UTC) with a finished daily challenge. */
export function streak(all: Record<string, unknown>, now = Date.now()): number {
  let day = now;
  if (all[todayKey(day)] === undefined) day -= 86400000;
  let n = 0;
  while (all[todayKey(day)] !== undefined) {
    n++;
    day -= 86400000;
  }
  return n;
}

export async function start(): Promise<boolean> {
  const language = await getLanguage("english");
  return MissedMode.start(wordsFor(todayKey(), language.words), "daily");
}
