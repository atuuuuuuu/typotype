// pure helpers for multiplayer races (no network, unit tested)

export type Player = {
  name: string;
  // which race this progress belongs to; stale progress from an older race is ignored
  raceId: string;
  // correctly typed characters
  typed: number;
  wpm: number;
  // percent of keystrokes that were correct
  acc: number;
  // ms from race start to finish, null while racing
  finishMs: number | null;
  // the room round this player pressed ready for (-1: not ready)
  readyRound: number;
  // the host whose clock this player has measured ("" until measured)
  syncedTo: string;
  // grows with every update from this player's device (also across reloads),
  // so a relayed copy never overwrites a newer direct one
  seq: number;
};

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeRoomCode(random = Math.random): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[Math.floor(random() * CODE_CHARS.length)];
  }
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

/** Correct characters typed in a row from the start of the text. */
export function correctPrefix(text: string, typed: string): number {
  let i = 0;
  while (i < typed.length && i < text.length && typed[i] === text[i]) i++;
  return i;
}

export function wpm(chars: number, ms: number): number {
  if (ms <= 0) return 0;
  return Math.round((chars / 5 / (ms / 60000)) * 10) / 10;
}

/** Finished players first (fastest first), then by progress. */
export function standings(
  players: [string, Player][],
  raceId: string,
): [string, Player][] {
  return players
    .filter(([, p]) => p.raceId === raceId)
    .sort(([, a], [, b]) => {
      if (a.finishMs !== null && b.finishMs !== null) {
        return a.finishMs - b.finishMs;
      }
      if (a.finishMs !== null) return -1;
      if (b.finishMs !== null) return 1;
      return b.typed - a.typed;
    });
}
