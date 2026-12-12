import { For, JSXElement, Show, createMemo } from "solid-js";

import * as Achievements from "../../test/engine/achievements";
import { results } from "../../test/engine/local-results";
import { FaSolidIcon } from "../../types/font-awesome";
import { cn } from "../../utils/cn";
import { Fa } from "../common/Fa";
import { H2, H3 } from "../common/Headers";
import { TIER_COLOR } from "../layout/overlays/AchievementCelebration";

const GROUPS: [Achievements.Group, string, string][] = [
  ["speed", "speed", "Counts 60 s+ tests at 95%+ accuracy."],
  ["precision", "precision", "Clean, even typing."],
  ["dedication", "dedication", "Time and tests add up."],
  ["streaks", "streaks", "Type every day."],
  ["practice", "practice", "Missed words, daily challenge, languages."],
  ["races", "races", "Race friends on the race page."],
];

const GROUP_ICON: Record<Achievements.Group, FaSolidIcon> = {
  speed: "fa-tachometer-alt",
  precision: "fa-bullseye",
  dedication: "fa-dumbbell",
  streaks: "fa-fire",
  practice: "fa-crosshairs",
  races: "fa-flag-checkered",
};

const dateFmt = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

export function AchievementsPage(): JSXElement {
  const ctx = createMemo(() => Achievements.context(results()));
  const total = Achievements.ACHIEVEMENTS.length;
  const got = (): number => Achievements.unlockedCount();
  // the closest locked one, to aim for next
  const next = createMemo(
    () =>
      Achievements.ACHIEVEMENTS.filter(
        (a) => Achievements.unlocked()[a.id] === undefined,
      )
        .map((a) => {
          const [cur, goal] = a.progress(ctx());
          return { a, frac: Math.min(1, cur / goal) };
        })
        .sort((x, y) => y.frac - x.frac)[0],
  );

  return (
    <div class="content-grid grid gap-10">
      <section class="grid gap-4">
        <H2 fa={{ icon: "fa-trophy" }} text="achievements" />
        <div class="flex flex-wrap items-end gap-10">
          <div>
            <div class="text-sub">unlocked</div>
            <div class="text-6xl text-main">
              {got()}
              <span class="text-3xl text-sub">/{total}</span>
            </div>
          </div>
          <For
            each={["bronze", "silver", "gold", "legend"] as Achievements.Tier[]}
          >
            {(tier) => {
              const all = Achievements.ACHIEVEMENTS.filter(
                (a) => a.tier === tier,
              );
              const have = (): number =>
                all.filter((a) => Achievements.unlocked()[a.id] !== undefined)
                  .length;
              return (
                <div>
                  <div class="text-sub">{tier}</div>
                  <div class="text-3xl" style={{ color: TIER_COLOR[tier] }}>
                    {have()}/{all.length}
                  </div>
                </div>
              );
            }}
          </For>
        </div>
        <div class="h-2 rounded bg-sub-alt">
          <div
            class="h-2 rounded bg-main transition-[width] duration-500"
            style={{ width: `${(got() / total) * 100}%` }}
          ></div>
        </div>
        <Show when={next()}>
          {(n) => (
            <div class="text-sub">
              closest next: <span class="text-text">{n().a.name}</span> (
              {Math.round(n().frac * 100)}%)
            </div>
          )}
        </Show>
      </section>

      <For each={GROUPS}>
        {([group, title, note]) => (
          <section>
            <H3 text={title} fa={{ icon: GROUP_ICON[group] }} />
            <p class="-mt-2 mb-4 text-sm text-sub">{note}</p>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <For
                each={Achievements.ACHIEVEMENTS.filter(
                  (a) => a.group === group,
                )}
              >
                {(a) => {
                  const at = (): number | undefined =>
                    Achievements.unlocked()[a.id];
                  const prog = (): [number, number] => a.progress(ctx());
                  const color = TIER_COLOR[a.tier];
                  return (
                    <div
                      data-achievement={a.id}
                      class={cn(
                        "grid grid-cols-[auto_1fr] items-center gap-4 rounded-lg bg-sub-alt p-4",
                      )}
                      style={{
                        "box-shadow":
                          at() !== undefined
                            ? `inset 0 0 0 2px ${color}`
                            : undefined,
                      }}
                    >
                      <div
                        class="grid h-14 w-14 place-items-center rounded-full text-2xl"
                        style={{
                          color:
                            at() !== undefined ? color : "var(--sub-color)",
                          background:
                            at() !== undefined
                              ? `${color}22`
                              : "var(--bg-color)",
                        }}
                      >
                        <Fa icon={at() !== undefined ? a.icon : "fa-lock"} />
                      </div>
                      <div class="grid gap-1">
                        <div class="flex items-baseline justify-between gap-2">
                          <span
                            class={
                              at() !== undefined ? "text-text" : "text-sub"
                            }
                          >
                            {a.name}
                          </span>
                          <span class="text-xs uppercase" style={{ color }}>
                            {a.tier}
                          </span>
                        </div>
                        <div class="text-sm text-sub">{a.description}</div>
                        <Show
                          when={at()}
                          fallback={
                            <div class="flex items-center gap-2 text-xs text-sub">
                              <div class="h-1.5 grow rounded bg-bg">
                                <div
                                  class="h-1.5 rounded"
                                  style={{
                                    width: `${Math.min(1, prog()[0] / prog()[1]) * 100}%`,
                                    background: color,
                                  }}
                                ></div>
                              </div>
                              <span>
                                {Math.min(prog()[0], prog()[1])}/{prog()[1]}
                              </span>
                            </div>
                          }
                        >
                          {(t) => (
                            <div class="text-xs" style={{ color }}>
                              unlocked {dateFmt.format(t())}
                            </div>
                          )}
                        </Show>
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>
          </section>
        )}
      </For>
    </div>
  );
}
