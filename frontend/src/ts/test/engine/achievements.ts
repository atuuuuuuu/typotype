import { createSignal } from "solid-js";
import { z } from "zod";
import { FaSolidIcon } from "../../types/font-awesome";
import { LocalStorageWithSchema } from "../../utils/local-storage-with-schema";
import * as DailyChallenge from "./daily-challenge";
import { currentStreak, LocalResult } from "./local-results";

// badges unlocked from the local results history (issue #64). They are meant
// to be earned: speed only counts in 60 s+ tests at 95%+ accuracy, so one
// quick test does not unlock a pile of them at once.

export type Tier = "bronze" | "silver" | "gold" | "legend";
export const TIER_RANK: Record<Tier, number> = {
  bronze: 0,
  silver: 1,
  gold: 2,
  legend: 3,
};

export type Group =
  | "speed"
  | "precision"
  | "dedication"
  | "streaks"
  | "practice"
  | "races";

export type Context = {
  results: LocalResult[];
  races: RaceStats;
  dailyDays: number;
};

export type Achievement = {
  id: string;
  name: string;
  description: string;
  icon: FaSolidIcon;
  tier: Tier;
  group: Group;
  /** [where you are, the goal]; unlocked when the first reaches the second */
  progress: (c: Context) => [number, number];
};

const serious = (r: LocalResult): boolean =>
  r.testDuration >= 60 && r.acc >= 95;
const bestSerious = (rs: LocalResult[]): number =>
  rs.reduce((m, r) => (serious(r) ? Math.max(m, r.wpm) : m), 0);
const speed =
  (wpm: number) =>
  (c: Context): [number, number] => [Math.floor(bestSerious(c.results)), wpm];
const tests =
  (n: number) =>
  (c: Context): [number, number] => [c.results.length, n];
const hours =
  (h: number) =>
  (c: Context): [number, number] => [
    Math.floor(c.results.reduce((a, r) => a + r.testDuration, 0) / 360) / 10,
    h,
  ];
const streak =
  (n: number) =>
  (c: Context): [number, number] => [currentStreak(c.results), n];

export const ACHIEVEMENTS: Achievement[] = [
  {
    id: "wpm-70",
    name: "Cruising",
    description: "70 wpm in a 60 s+ test at 95%+ accuracy",
    icon: "fa-running",
    tier: "bronze",
    group: "speed",
    progress: speed(70),
  },
  {
    id: "wpm-100",
    name: "Triple digits",
    description: "100 wpm in a 60 s+ test at 95%+ accuracy",
    icon: "fa-rocket",
    tier: "silver",
    group: "speed",
    progress: speed(100),
  },
  {
    id: "wpm-130",
    name: "Blur",
    description: "130 wpm in a 60 s+ test at 95%+ accuracy",
    icon: "fa-meteor",
    tier: "gold",
    group: "speed",
    progress: speed(130),
  },
  {
    id: "wpm-160",
    name: "Untouchable",
    description: "160 wpm in a 60 s+ test at 95%+ accuracy",
    icon: "fa-crown",
    tier: "legend",
    group: "speed",
    progress: speed(160),
  },
  {
    id: "perfect",
    name: "Flawless",
    description: "100% accuracy in a 60 s+ test",
    icon: "fa-gem",
    tier: "silver",
    group: "precision",
    progress: (c) => [
      c.results.some((r) => r.testDuration >= 60 && r.acc >= 100) ? 1 : 0,
      1,
    ],
  },
  {
    id: "steady",
    name: "Metronome",
    description: "85% consistency in a 60 s+ test",
    icon: "fa-wave-square",
    tier: "silver",
    group: "precision",
    progress: (c) => [
      Math.floor(
        c.results.reduce(
          (m, r) => (r.testDuration >= 60 ? Math.max(m, r.consistency) : m),
          0,
        ),
      ),
      85,
    ],
  },
  {
    id: "tests-100",
    name: "Regular",
    description: "Finish 100 tests",
    icon: "fa-redo",
    tier: "bronze",
    group: "dedication",
    progress: tests(100),
  },
  {
    id: "tests-1000",
    name: "Dedicated",
    description: "Finish 1,000 tests",
    icon: "fa-medal",
    tier: "gold",
    group: "dedication",
    progress: tests(1000),
  },
  {
    id: "hour",
    name: "Hour of power",
    description: "Type for 1 hour in total",
    icon: "fa-hourglass-half",
    tier: "bronze",
    group: "dedication",
    progress: hours(1),
  },
  {
    id: "hours-10",
    name: "Marathon",
    description: "Type for 10 hours in total",
    icon: "fa-hourglass-end",
    tier: "silver",
    group: "dedication",
    progress: hours(10),
  },
  {
    id: "hours-50",
    name: "Iron fingers",
    description: "Type for 50 hours in total",
    icon: "fa-dumbbell",
    tier: "gold",
    group: "dedication",
    progress: hours(50),
  },
  {
    id: "streak-3",
    name: "Habit",
    description: "Type 3 days in a row",
    icon: "fa-fire",
    tier: "bronze",
    group: "streaks",
    progress: streak(3),
  },
  {
    id: "streak-7",
    name: "On fire",
    description: "Type 7 days in a row",
    icon: "fa-fire-alt",
    tier: "silver",
    group: "streaks",
    progress: streak(7),
  },
  {
    id: "streak-30",
    name: "Unstoppable",
    description: "Type 30 days in a row",
    icon: "fa-calendar-check",
    tier: "gold",
    group: "streaks",
    progress: streak(30),
  },
  {
    id: "missed-10",
    name: "Facing your typos",
    description: "Finish 10 tests in missed words mode",
    icon: "fa-crosshairs",
    tier: "bronze",
    group: "practice",
    progress: (c) => [c.results.filter((r) => r.missedMode).length, 10],
  },
  {
    id: "daily-7",
    name: "Daily devotion",
    description: "Finish the daily challenge on 7 days",
    icon: "fa-calendar-day",
    tier: "silver",
    group: "practice",
    progress: (c) => [c.dailyDays, 7],
  },
  {
    id: "polyglot",
    name: "Polyglot",
    description: "Finish 60 s+ tests in 3 languages",
    icon: "fa-globe",
    tier: "silver",
    group: "practice",
    progress: (c) => [
      new Set(
        c.results.filter((r) => r.testDuration >= 60).map((r) => r.language),
      ).size,
      3,
    ],
  },
  {
    id: "race-1",
    name: "Green light",
    description: "Finish a race against someone",
    icon: "fa-flag-checkered",
    tier: "bronze",
    group: "races",
    progress: (c) => [c.races.finished, 1],
  },
  {
    id: "race-win",
    name: "First across the line",
    description: "Win a race",
    icon: "fa-award",
    tier: "silver",
    group: "races",
    progress: (c) => [c.races.wins, 1],
  },
  {
    id: "race-win-10",
    name: "Champion",
    description: "Win 10 races",
    icon: "fa-trophy",
    tier: "gold",
    group: "races",
    progress: (c) => [c.races.wins, 10],
  },
];

export function isDone(a: Achievement, c: Context): boolean {
  const [cur, goal] = a.progress(c);
  return cur >= goal;
}

const RaceStatsSchema = z.object({ finished: z.number(), wins: z.number() });
export type RaceStats = z.infer<typeof RaceStatsSchema>;
const raceLS = new LocalStorageWithSchema({
  key: "raceStats",
  schema: RaceStatsSchema,
  fallback: { finished: 0, wins: 0 },
});
const [races, setRaces] = createSignal<RaceStats>(raceLS.get());
export { races };

const unlockedLS = new LocalStorageWithSchema({
  key: "achievements",
  schema: z.record(z.string(), z.number()),
  fallback: {},
});
const [unlocked, setUnlocked] = createSignal<Record<string, number>>(
  unlockedLS.get(),
);
export { unlocked };

/** Unlocked badges that still exist (older versions had a few more). */
export function unlockedCount(): number {
  return ACHIEVEMENTS.filter((a) => unlocked()[a.id] !== undefined).length;
}

/** What the celebration overlay shows: the best new badge and how many came with it. */
const [celebration, setCelebration] = createSignal<{
  achievement: Achievement;
  more: number;
} | null>(null);
export { celebration };
export function dismiss(): void {
  setCelebration(null);
}

export function context(results: LocalResult[]): Context {
  return {
    results,
    races: races(),
    dailyDays: Object.keys(DailyChallenge.results()).length,
  };
}

/** Unlocks what is now earned; returns only the new ones, best tier first. */
export function check(c: Context, now = Date.now()): Achievement[] {
  const have = unlocked();
  const fresh = ACHIEVEMENTS.filter(
    (a) => have[a.id] === undefined && isDone(a, c),
  ).sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier]);
  if (fresh.length === 0) return [];
  const next = { ...have };
  for (const a of fresh) next[a.id] = now;
  unlockedLS.set(next);
  setUnlocked(next);
  return fresh;
}

/** Checks and, when something new unlocks, shows one celebration for it. */
export function checkAndCelebrate(c: Context): void {
  const fresh = check(c);
  const best = fresh[0];
  if (best !== undefined) {
    setCelebration({ achievement: best, more: fresh.length - 1 });
  }
}

export function recordRace(won: boolean, results: LocalResult[]): void {
  const next = {
    finished: races().finished + 1,
    wins: races().wins + (won ? 1 : 0),
  };
  raceLS.set(next);
  setRaces(next);
  checkAndCelebrate(context(results));
}
