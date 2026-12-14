import {
  createEffect,
  createMemo,
  createSignal,
  For,
  JSXElement,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js";

import { joinLobby, joinRaceRoom, Lobby } from "../../race/connection";
import {
  LANGUAGES,
  LENGTHS,
  MAX_RACERS,
  MIN_RACERS,
  phaseAt,
  QuoteLength,
  Race,
  readyRacers,
  roomAd,
  RoomConfig,
} from "../../race/protocol";
import {
  correctPrefix,
  makeRoomCode,
  normalizeRoomCode,
  Player,
  standings,
  wpm,
} from "../../race/race-utils";
import { showNoticeNotification } from "../../states/notifications";
import * as Achievements from "../../test/engine/achievements";
import * as LocalResults from "../../test/engine/local-results";
import { cn } from "../../utils/cn";
import { Button } from "../common/Button";
import { H2, H3 } from "../common/Headers";

const NAME_KEY = "typotypeRaceName";
const TYPED_KEY = "typotypeRaceTyped";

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

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

export function RacePage(): JSXElement {
  const [roomCode, setRoomCode] = createSignal(roomFromUrl());
  // set only by the person who made the room, for the first snapshot
  const [created, setCreated] = createSignal<RoomConfig | null>(null);
  const [name, setName] = createSignal(
    localStorage.getItem(NAME_KEY) ??
      `typist${Math.floor(Math.random() * 1000)}`,
  );
  const [joinInput, setJoinInput] = createSignal("");
  const [length, setLength] = createSignal<QuoteLength>("medium");
  const [language, setLanguage] = createSignal("english");
  const [isPublic, setIsPublic] = createSignal(true);

  // the lobby lives as long as the page: browsing reads ads, hosting sends one
  const lobby = joinLobby();
  onCleanup(() => lobby.leave());

  const cleanName = (): string =>
    name().trim().slice(0, 20) || `typist${Math.floor(Math.random() * 1000)}`;

  const enter = (code: string, config: RoomConfig | null = null): void => {
    const clean = normalizeRoomCode(code);
    if (clean.length !== 6) {
      showNoticeNotification("Room codes have 6 letters or numbers");
      return;
    }
    localStorage.setItem(NAME_KEY, cleanName());
    setName(cleanName());
    setCreated(config);
    setRoomInUrl(clean);
    setRoomCode(clean);
  };

  const create = (): void => {
    enter(makeRoomCode(), {
      name: `${cleanName()}'s room`,
      language: language(),
      length: length(),
      isPublic: isPublic(),
    });
  };

  const leave = (): void => {
    setRoomInUrl(null);
    setCreated(null);
    setRoomCode("");
  };

  return (
    <div class="content-grid grid gap-8">
      <section>
        <H2 fa={{ icon: "fa-flag-checkered" }} text="race" />
        <p class="text-sub">
          Race other people on the same quote. Public rooms show up below for
          anyone on this page; private rooms need the link. Connections go
          straight between browsers, so nothing is stored anywhere.
        </p>
      </section>
      <Show
        when={roomCode()}
        keyed
        fallback={
          <>
            <label class="grid max-w-[600px] gap-1">
              <span class="text-sub">your name</span>
              <input
                class="rounded bg-sub-alt p-2 text-text"
                value={name()}
                maxLength={20}
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </label>
            <RoomBrowser lobby={lobby} onJoin={(code) => enter(code)} />
            <section class="grid gap-4">
              <H3 fa={{ icon: "fa-plus" }} text="new room" />
              <div class="flex flex-wrap items-center gap-2">
                <For each={LENGTHS}>
                  {(l) => (
                    <Button
                      text={l}
                      active={length() === l}
                      onClick={() => setLength(l)}
                    />
                  )}
                </For>
                <LanguageSelect value={language()} onChange={setLanguage} />
                <Button
                  text="public"
                  fa={{ icon: "fa-globe" }}
                  active={isPublic()}
                  onClick={() => setIsPublic(true)}
                />
                <Button
                  text="private"
                  fa={{ icon: "fa-lock" }}
                  active={!isPublic()}
                  onClick={() => setIsPublic(false)}
                />
                <Button text="create room" onClick={create} />
              </div>
              <form
                class="flex max-w-[600px] gap-2"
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
                <Button type="submit" text="join with code" />
              </form>
            </section>
          </>
        }
      >
        {(code) => (
          <RaceRoomView
            code={code}
            name={untrack(cleanName)}
            create={untrack(created)}
            lobby={lobby}
            onLeave={leave}
          />
        )}
      </Show>
    </div>
  );
}

function LanguageSelect(props: {
  value: string;
  onChange: (language: string) => void;
}): JSXElement {
  return (
    <select
      class="rounded bg-sub-alt p-2 text-text"
      aria-label="language"
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      <For each={LANGUAGES}>
        {(l) => (
          <option value={l} selected={l === props.value}>
            {l}
          </option>
        )}
      </For>
    </select>
  );
}

function RoomBrowser(props: {
  lobby: Lobby;
  onJoin: (code: string) => void;
}): JSXElement {
  return (
    <section class="grid gap-2">
      <H3 fa={{ icon: "fa-door-open" }} text="open rooms" />
      <p class="text-sm text-sub">
        {props.lobby.people() === 0
          ? "looking for other racers…"
          : `${props.lobby.people()} other ${props.lobby.people() === 1 ? "person" : "people"} on this page`}
      </p>
      <Show
        when={props.lobby.ads().length > 0}
        fallback={
          <p class="text-sub">
            No open rooms right now. Create a public one and it shows up here
            for everyone.
          </p>
        }
      >
        <div class="grid gap-1">
          <For each={props.lobby.ads()}>
            {(ad) => (
              <div class="grid grid-cols-[1fr_auto] items-center gap-4 rounded p-2 hover:bg-sub-alt sm:grid-cols-[1fr_10em_5em_9em_auto]">
                <div class="truncate">{ad.name}</div>
                <div class="hidden text-sub sm:block">
                  {ad.language} · {ad.length}
                </div>
                <div class="hidden text-sub sm:block">
                  {ad.players}/{ad.max}
                </div>
                <div class="hidden text-sub sm:block">
                  {ad.ready >= MIN_RACERS && ad.ready === ad.players
                    ? "about to start"
                    : "waiting"}
                </div>
                <Button text="join" onClick={() => props.onJoin(ad.code)} />
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}

type Typed = { raceId: string; text: string; keys: number; errors: number };

function RaceRoomView(props: {
  code: string;
  name: string;
  create: RoomConfig | null;
  lobby: Lobby;
  onLeave: () => void;
}): JSXElement {
  // the view is keyed by room code, so one connection per mount
  const code = untrack(() => props.code);
  const room = joinRaceRoom(
    code,
    untrack(() => props.name),
    untrack(() => props.create),
  );
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 50);
  onCleanup(() => {
    clearInterval(timer);
    props.lobby.advertise(null);
    room.leave();
  });

  const isHost = (): boolean => {
    const s = room.snap();
    return s !== null && s.host === room.selfId();
  };

  // public rooms advertise themselves while this tab is the host
  createEffect(() => {
    const s = room.snap();
    props.lobby.advertise(
      s !== null && isHost()
        ? roomAd(code, s, room.players(), room.present())
        : null,
    );
  });

  // local time of each race's start; fixed once known so a clock resync or a
  // host change mid race cannot move the finish line
  const starts = new Map<string, number>();
  const localStart = (race: Race): number | null => {
    const known = starts.get(race.raceId);
    if (known !== undefined) return known;
    const offset = room.offset();
    if (offset === null) return null;
    const local = race.startAt - offset;
    starts.set(race.raceId, local);
    return local;
  };

  const phase = createMemo(() => {
    const s = room.snap();
    if (s === null) return null;
    if (s.stage !== "race" || s.race === null) return phaseAt(s, 0);
    const start = localStart(s.race);
    // not synced with the host yet: hold the countdown
    if (start === null) return "countdown";
    return now() < start ? "countdown" : "racing";
  });

  const race = (): Race | null => room.snap()?.race ?? null;

  // re-render at the exact start instead of on the next 50 ms tick
  createEffect(() => {
    const r = race();
    const start = r === null ? null : localStart(r);
    if (start === null || start <= Date.now()) return;
    const t = setTimeout(() => setNow(Date.now()), start - Date.now());
    onCleanup(() => clearTimeout(t));
  });
  const inRace = (): boolean =>
    race()?.participants.includes(room.selfId()) ?? false;

  const loadTyped = (raceId: string): Typed => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(TYPED_KEY) ?? "null",
      ) as Typed | null;
      if (saved?.raceId === raceId) return saved;
    } catch {
      // ignore
    }
    return { raceId, text: "", keys: 0, errors: 0 };
  };
  const [typed, setTyped] = createSignal<Typed>({
    raceId: "",
    text: "",
    keys: 0,
    errors: 0,
  });
  // a reload mid race picks up where the racer was
  createEffect(
    on(
      () => race()?.raceId,
      (raceId) => {
        if (raceId !== undefined) setTyped(loadTyped(raceId));
      },
    ),
  );

  const mine = (): Player | undefined => room.players()[room.selfId()];
  const finished = (): boolean => {
    const r = race();
    const p = mine();
    return r !== null && p?.raceId === r.raceId && p.finishMs !== null;
  };

  let counted = "";
  const onType = (value: string): void => {
    const r = race();
    const start = r === null ? null : localStart(r);
    if (r === null || start === null || phase() !== "racing" || finished()) {
      return;
    }
    if (!inRace()) return;
    const prev = typed().raceId === r.raceId ? typed() : loadTyped(r.raceId);
    let { keys, errors } = prev;
    // every added character is a keystroke; wrong ones count against accuracy
    for (let i = prev.text.length; i < value.length; i++) {
      keys++;
      if (value[i] !== r.text[i]) errors++;
    }
    const next = { raceId: r.raceId, text: value, keys, errors };
    setTyped(next);
    sessionStorage.setItem(TYPED_KEY, JSON.stringify(next));

    const done = correctPrefix(r.text, value);
    const elapsed = Date.now() - start;
    const complete = done === r.text.length;
    room.progress({
      raceId: r.raceId,
      typed: done,
      wpm: wpm(done, elapsed),
      acc: keys === 0 ? 100 : Math.round(((keys - errors) / keys) * 1000) / 10,
      finishMs: complete ? elapsed : null,
    });
    if (complete && counted !== r.raceId) {
      counted = r.raceId;
      const others = r.participants.filter((id) => id !== room.selfId());
      // a race only counts with someone else in it
      if (others.length > 0) {
        const won = others.every((id) => {
          const p = room.players()[id];
          return p?.raceId !== r.raceId || p.finishMs === null;
        });
        Achievements.recordRace(won, LocalResults.results());
      }
    }
  };

  const copyLink = (): void => {
    void navigator.clipboard
      .writeText(window.location.href)
      .then(() => showNoticeNotification("Room link copied"));
  };

  const ready = createMemo(() => {
    const s = room.snap();
    return s === null ? [] : readyRacers(s, room.players(), room.present());
  });
  const amReady = (): boolean => room.snap()?.round === mine()?.readyRound;

  // people in the room now, plus racers of the current race who dropped out
  const shown = createMemo(() => {
    const all = room.players();
    const ids = new Set(room.present());
    for (const id of race()?.participants ?? []) ids.add(id);
    const entries = [...ids]
      .filter((id) => all[id] !== undefined)
      .map((id) => [id, all[id]] as [string, (typeof all)[string]]);
    const r = race();
    if (r === null || room.snap()?.stage === "waiting") return entries;
    const racing = standings(
      entries.filter(([id]) => r.participants.includes(id)),
      r.raceId,
    );
    const rest = entries.filter(
      ([id]) => !racing.some(([racer]) => racer === id),
    );
    return [...racing, ...rest];
  });

  return (
    <Show
      when={room.snap()}
      fallback={
        <section class="grid gap-4">
          <p class="text-sub">
            {room.error() ?? `Connecting to room ${code}…`}
          </p>
          <div>
            <Button text="back to rooms" onClick={props.onLeave} />
          </div>
        </section>
      }
    >
      {(snap) => (
        <>
          <section class="flex flex-wrap items-center gap-4">
            <div>
              {snap().config.name}{" "}
              <span class="text-2xl text-main">{code}</span>
            </div>
            <span class="text-sub">
              {snap().config.isPublic ? "public" : "private"} ·{" "}
              {snap().config.language} · {snap().config.length}
            </span>
            <Button
              text="copy link"
              fa={{ icon: "fa-link" }}
              onClick={copyLink}
            />
            <Button text="leave" variant="text" onClick={props.onLeave} />
          </section>

          <Show when={phase() === "waiting"}>
            <section class="flex flex-wrap items-center gap-2">
              <Show
                when={isHost()}
                fallback={
                  <Button
                    text={amReady() ? "ready" : "not ready"}
                    fa={{ icon: amReady() ? "fa-check" : "fa-times" }}
                    active={amReady()}
                    onClick={() => room.setReady(!amReady())}
                  />
                }
              >
                <For each={LENGTHS}>
                  {(l) => (
                    <Button
                      text={l}
                      active={snap().config.length === l}
                      onClick={() =>
                        room.setConfig({ ...snap().config, length: l })
                      }
                    />
                  )}
                </For>
                <LanguageSelect
                  value={snap().config.language}
                  onChange={(language) =>
                    room.setConfig({ ...snap().config, language })
                  }
                />
                <Button
                  text="start race"
                  fa={{ icon: "fa-play" }}
                  disabled={
                    ready().filter((id) => id !== room.selfId()).length <
                    MIN_RACERS - 1
                  }
                  onClick={() => void room.start()}
                />
              </Show>
              <span class="text-sub">
                {isHost()
                  ? ready().filter((id) => id !== room.selfId()).length === 0
                    ? "start opens when someone else is ready"
                    : "racers who are not ready watch this one"
                  : "the host starts the race"}
              </span>
            </section>
          </Show>

          <section>
            <H3
              fa={{ icon: "fa-users" }}
              text={`racers ${room.present().size}/${MAX_RACERS}`}
            />
            <div class="grid gap-2">
              <For each={shown()}>
                {([id, p], i) => {
                  const racing = (): boolean =>
                    phase() !== "waiting" &&
                    race() !== null &&
                    p.raceId === race()?.raceId;
                  const pct = (): number =>
                    racing() ? (p.typed / (race()?.text.length ?? 1)) * 100 : 0;
                  const status = (): string => {
                    if (!room.present().has(id)) return "left";
                    if (phase() === "waiting") {
                      if (ready().includes(id) || id === snap().host) {
                        return "ready";
                      }
                      // pressed ready, clock not measured against the host yet
                      return p.readyRound === snap().round
                        ? "syncing"
                        : "not ready";
                    }
                    if (!(race()?.participants.includes(id) ?? false)) {
                      return "watching";
                    }
                    if (racing()) {
                      return `${Math.round(p.wpm)} wpm ${Math.round(p.acc)}%`;
                    }
                    return "";
                  };
                  return (
                    <div class="grid grid-cols-[8em_1fr_8em] items-center gap-4 sm:grid-cols-[12em_1fr_10em]">
                      <div
                        class={cn("truncate", {
                          "text-main": id === room.selfId(),
                          "text-sub": !room.present().has(id),
                        })}
                      >
                        {p.finishMs !== null && racing() ? `${i() + 1}. ` : ""}
                        {p.name}
                        {id === snap().host ? " (host)" : ""}
                      </div>
                      <div class="h-3 rounded bg-sub-alt">
                        <div
                          class="h-3 rounded bg-main transition-[width] duration-200"
                          style={{ width: `${pct()}%` }}
                        ></div>
                      </div>
                      <div class="text-right text-sub">{status()}</div>
                    </div>
                  );
                }}
              </For>
            </div>
            <Show
              when={phase() === "waiting" && room.present().size < MIN_RACERS}
            >
              <p class="mt-2 text-sub">
                Waiting for others.{" "}
                {snap().config.isPublic
                  ? "This room is listed for everyone on the race page."
                  : "Send them the room link."}
              </p>
            </Show>
          </section>

          <Show when={phase() === "finished"}>
            <section class="grid gap-2">
              <H3 fa={{ icon: "fa-trophy" }} text="results" />
              <div class="grid grid-cols-[2em_1fr_5em_5em_5em] gap-2">
                <div class="text-sub">#</div>
                <div class="text-sub">name</div>
                <div class="text-right text-sub">wpm</div>
                <div class="text-right text-sub">acc</div>
                <div class="text-right text-sub">time</div>
                <For each={snap().results}>
                  {(r, i) => (
                    <>
                      <div class="text-sub">{i() + 1}</div>
                      <div
                        class={cn("truncate", {
                          "text-main": r.userId === room.selfId(),
                        })}
                      >
                        {r.name}
                      </div>
                      <div class="text-right">{Math.round(r.wpm)}</div>
                      <div class="text-right">{Math.round(r.acc)}%</div>
                      <div class="text-right">
                        {r.finishMs === null ? "dnf" : seconds(r.finishMs)}
                      </div>
                    </>
                  )}
                </For>
              </div>
              <div class="flex items-center gap-4">
                <Show
                  when={isHost()}
                  fallback={
                    <span class="text-sub">
                      waiting for the host to open the next race
                    </span>
                  }
                >
                  <Button
                    text="next race"
                    fa={{ icon: "fa-redo" }}
                    onClick={room.nextRace}
                  />
                </Show>
              </div>
            </section>
          </Show>

          <Show
            when={
              phase() === "countdown" || phase() === "racing" ? race() : null
            }
          >
            {(r) => (
              <section class="grid gap-4">
                <Show when={phase() === "countdown"}>
                  <div class="text-center text-6xl text-main">
                    {(() => {
                      const start = localStart(r());
                      return start === null
                        ? "…"
                        : Math.max(1, Math.ceil((start - now()) / 1000));
                    })()}
                  </div>
                </Show>
                <p class="text-2xl leading-relaxed">
                  <RaceText text={r().text} typed={typed().text} />
                </p>
                <p class="text-sm text-sub">{r().source}</p>
                <Show
                  when={inRace()}
                  fallback={
                    <p class="text-sub">
                      You joined during this race. You are in the next one.
                    </p>
                  }
                >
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
                    value={typed().text}
                    autocomplete="off"
                    ref={(el) => {
                      // focus the moment typing opens
                      createEffect(() => {
                        if (phase() === "racing" && !finished()) el.focus();
                      });
                    }}
                    onInput={(e) => onType(e.currentTarget.value)}
                    onPaste={(e) => e.preventDefault()}
                  />
                </Show>
              </section>
            )}
          </Show>
        </>
      )}
    </Show>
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
