import {
  For,
  JSXElement,
  Show,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js";
import { joinRoom } from "trystero";

import {
  correctPrefix,
  makeRoomCode,
  normalizeRoomCode,
  Player,
  RaceState,
  standings,
  wpm,
} from "../../race/race-utils";
import { showNoticeNotification } from "../../states/notifications";
import * as Achievements from "../../test/engine/achievements";
import * as LocalResults from "../../test/engine/local-results";
import { cn } from "../../utils/cn";
import { Button } from "../common/Button";
import { H2, H3 } from "../common/Headers";

// peer-to-peer: browsers find each other through public relays, then talk
// directly over WebRTC. There is no TypoType server.
const APP_ID = "typotype.atuuuuuuu.github.io";
const COUNTDOWN_MS = 5000;
const NAME_KEY = "typotypeRaceName";

type Quote = { text: string; source: string; length: number };

async function randomQuote(): Promise<{ text: string; source: string }> {
  try {
    const res = await fetch("/quotes/english.json");
    const data = (await res.json()) as { quotes: Quote[] };
    // medium quotes race best: long enough to pass people, short enough to finish
    const pool = data.quotes.filter((q) => q.length >= 150 && q.length <= 350);
    const q = pool[Math.floor(Math.random() * pool.length)];
    if (q !== undefined) return { text: q.text, source: q.source };
  } catch {
    // fall through to the built-in text
  }
  return {
    text: "The quick brown fox jumps over the lazy dog while the monkey types every word as fast as it can.",
    source: "TypoType",
  };
}

function roomFromUrl(): string {
  return normalizeRoomCode(
    new URLSearchParams(window.location.search).get("room") ?? "",
  );
}

function setRoomInUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code === null) url.searchParams.delete("room");
  else url.searchParams.set("room", code);
  window.history.replaceState(window.history.state, "", url);
}

export function RacePage(): JSXElement {
  const [roomCode, setRoomCode] = createSignal(roomFromUrl());
  const [name, setName] = createSignal(
    localStorage.getItem(NAME_KEY) ??
      `typist${Math.floor(Math.random() * 1000)}`,
  );
  const [joinInput, setJoinInput] = createSignal("");

  const enter = (code: string): void => {
    const clean = normalizeRoomCode(code);
    if (clean.length !== 6) {
      showNoticeNotification("Room codes have 6 letters or numbers");
      return;
    }
    localStorage.setItem(NAME_KEY, name());
    setRoomInUrl(clean);
    setRoomCode(clean);
  };

  const leave = (): void => {
    setRoomInUrl(null);
    setRoomCode("");
  };

  return (
    <div class="content-grid grid gap-8">
      <section>
        <H2 fa={{ icon: "fa-flag-checkered" }} text="race" />
        <p class="text-sub">
          Race friends on the same quote. Make a room, send the link, press
          start. Connections go straight between browsers, so nothing is stored
          anywhere.
        </p>
      </section>
      <Show
        when={roomCode() !== ""}
        fallback={
          <section class="grid max-w-[600px] gap-4">
            <label class="grid gap-1">
              <span class="text-sub">your name</span>
              <input
                class="rounded bg-sub-alt p-2 text-text"
                value={name()}
                maxLength={20}
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </label>
            <Button
              text="create room"
              fa={{ icon: "fa-plus" }}
              onClick={() => enter(makeRoomCode())}
            />
            <form
              class="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                enter(joinInput());
              }}
            >
              <input
                class="grow rounded bg-sub-alt p-2 text-text uppercase"
                placeholder="room code"
                value={joinInput()}
                onInput={(e) => setJoinInput(e.currentTarget.value)}
              />
              <Button type="submit" text="join" />
            </form>
          </section>
        }
      >
        <RaceRoom code={roomCode()} name={name()} onLeave={leave} />
      </Show>
    </div>
  );
}

function RaceRoom(props: {
  code: string;
  name: string;
  onLeave: () => void;
}): JSXElement {
  // identity "none": every tab is its own racer, no keys kept in storage
  // a room lives as long as this component: the page remounts it per code
  const code = untrack(() => props.code);
  const playerName = untrack(() => props.name);
  const room = joinRoom({ appId: APP_ID, identity: "none" }, code);
  const race = room.makeState<RaceState>("race", null);
  const me = room.makeUserState<Player>("player", {
    name: playerName,
    raceId: "",
    typed: 0,
    wpm: 0,
    finishMs: null,
  });

  const [raceState, setRaceState] = createSignal<RaceState>(race.get());
  const [players, setPlayers] = createSignal<[string, Player][]>([]);
  const [selfId, setSelfId] = createSignal("");
  const [now, setNow] = createSignal(Date.now());
  const [typed, setTyped] = createSignal("");

  const refreshPlayers = (): void => {
    setPlayers(Object.entries(me.getAll()) as [string, Player][]);
  };

  void room.getSelf().then((self) => setSelfId(self.userId));
  // user state only shows up for others (and getAll) after a first set
  void me.set(me.get());
  const offRace = race.onChange((value) => {
    setRaceState(value);
    setTyped("");
  });
  const offPlayers = me.onChange(() => refreshPlayers(), { replay: true });
  const offLeave = room.onUserLeave(() => refreshPlayers());
  const timer = setInterval(() => setNow(Date.now()), 100);

  onCleanup(() => {
    clearInterval(timer);
    offRace();
    offPlayers();
    offLeave();
    void room.leave();
  });

  const phase = createMemo((): "idle" | "countdown" | "racing" => {
    const r = raceState();
    if (r === null) return "idle";
    return now() < r.startAt ? "countdown" : "racing";
  });

  const mine = (): Player | undefined =>
    players().find(([id]) => id === selfId())?.[1];
  const finished = (): boolean => {
    const r = raceState();
    const p = mine();
    return r !== null && p?.raceId === r.raceId && p.finishMs !== null;
  };
  const allDone = (): boolean => {
    const r = raceState();
    if (r === null) return true;
    const racers = players().filter(([, p]) => p.raceId === r.raceId);
    return racers.length > 0 && racers.every(([, p]) => p.finishMs !== null);
  };

  const start = async (): Promise<void> => {
    const quote = await randomQuote();
    await race.set({
      raceId: makeRoomCode(),
      text: quote.text,
      source: quote.source,
      startAt: Date.now() + COUNTDOWN_MS,
    });
  };

  let countedRace = "";
  const onType = (value: string): void => {
    const r = raceState();
    if (r === null || phase() !== "racing" || finished()) return;
    setTyped(value);
    const done = correctPrefix(r.text, value);
    const elapsed = Date.now() - r.startAt;
    const complete = done === r.text.length;
    void me.set({
      name: playerName,
      raceId: r.raceId,
      typed: done,
      wpm: wpm(done, elapsed),
      finishMs: complete ? elapsed : null,
    });
    if (complete && countedRace !== r.raceId) {
      countedRace = r.raceId;
      const others = players().filter(
        ([id, p]) => id !== selfId() && p.raceId === r.raceId,
      );
      // a race only counts with someone else in it
      if (others.length > 0) {
        const won = others.every(([, p]) => p.finishMs === null);
        Achievements.recordRace(won, LocalResults.results());
      }
    }
  };

  const copyLink = (): void => {
    void navigator.clipboard
      .writeText(window.location.href)
      .then(() => showNoticeNotification("Room link copied"));
  };

  return (
    <>
      <section class="flex flex-wrap items-center gap-4">
        <div>
          room <span class="text-2xl text-main">{props.code}</span>
        </div>
        <Button text="copy link" fa={{ icon: "fa-link" }} onClick={copyLink} />
        <Show
          when={
            phase() !== "countdown" &&
            (phase() === "idle" || allDone() || finished())
          }
        >
          <Button
            text={raceState() === null ? "start race" : "new race"}
            fa={{ icon: "fa-play" }}
            onClick={() => void start()}
          />
        </Show>
        <Button text="leave" variant="text" onClick={props.onLeave} />
      </section>

      <section>
        <H3 fa={{ icon: "fa-users" }} text={`racers ${players().length}`} />
        <div class="grid gap-2">
          <For
            each={
              raceState() === null
                ? players()
                : [
                    ...standings(players(), raceState()?.raceId ?? ""),
                    ...players().filter(
                      ([, p]) => p.raceId !== raceState()?.raceId,
                    ),
                  ]
            }
          >
            {([id, p], i) => {
              const inRace = (): boolean => p.raceId === raceState()?.raceId;
              const pct = (): number =>
                inRace() && raceState() !== null
                  ? (p.typed / (raceState()?.text.length ?? 1)) * 100
                  : 0;
              return (
                <div class="grid grid-cols-[10em_1fr_6em] items-center gap-4">
                  <div class={cn("truncate", { "text-main": id === selfId() })}>
                    {p.finishMs !== null && inRace() ? `${i() + 1}. ` : ""}
                    {p.name}
                  </div>
                  <div class="h-3 rounded bg-sub-alt">
                    <div
                      class="h-3 rounded bg-main transition-[width] duration-200"
                      style={{ width: `${pct()}%` }}
                    ></div>
                  </div>
                  <div class="text-right text-sub">
                    {inRace() ? `${Math.round(p.wpm)} wpm` : "waiting"}
                  </div>
                </div>
              );
            }}
          </For>
        </div>
        <Show when={players().length < 2}>
          <p class="mt-2 text-sub">
            Waiting for others. Send them the room link.
          </p>
        </Show>
      </section>

      <Show when={raceState()}>
        {(r) => (
          <section class="grid gap-4">
            <Show when={phase() === "countdown"}>
              <div class="text-center text-6xl text-main">
                {Math.ceil((r().startAt - now()) / 1000)}
              </div>
            </Show>
            <p class="text-2xl leading-relaxed">
              <RaceText text={r().text} typed={typed()} />
            </p>
            <p class="text-sm text-sub">{r().source}</p>
            <input
              class="rounded bg-sub-alt p-3 text-xl text-text"
              disabled={phase() !== "racing" || finished()}
              placeholder={
                finished()
                  ? `finished: ${Math.round(mine()?.wpm ?? 0)} wpm`
                  : phase() === "racing"
                    ? "type here"
                    : "get ready"
              }
              value={typed()}
              autocomplete="off"
              ref={(el) => {
                // focus as soon as typing opens
                const t = setInterval(() => {
                  if (phase() === "racing" && !finished()) {
                    el.focus();
                    clearInterval(t);
                  }
                }, 100);
                onCleanup(() => clearInterval(t));
              }}
              onInput={(e) => onType(e.currentTarget.value)}
              onPaste={(e) => e.preventDefault()}
            />
          </section>
        )}
      </Show>
    </>
  );
}

function RaceText(props: { text: string; typed: string }): JSXElement {
  const done = (): number => correctPrefix(props.text, props.typed);
  // characters typed past the first mistake show as errors
  const wrongEnd = (): number =>
    Math.min(props.text.length, Math.max(done(), props.typed.length));
  return (
    <>
      <span class="text-text">{props.text.slice(0, done())}</span>
      <span class="bg-error text-bg">
        {props.text.slice(done(), wrongEnd())}
      </span>
      <span class="border-l-2 border-caret text-sub">
        {props.text.slice(wrongEnd())}
      </span>
    </>
  );
}
