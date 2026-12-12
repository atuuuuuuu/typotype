import { For, JSXElement, Show, createEffect, onCleanup } from "solid-js";

import { getConfig } from "../../../config/store";
import { navigate } from "../../../router/navigate";
import * as Achievements from "../../../test/engine/achievements";
import { Fa } from "../../common/Fa";

export const TIER_COLOR: Record<Achievements.Tier, string> = {
  bronze: "#d08c5b",
  silver: "#c9d3de",
  gold: "#f5c542",
  legend: "#c58cff",
};

// a short rising chord, so an unlock sounds like one
function chime(tier: Achievements.Tier): void {
  const volume = getConfig.soundVolume;
  if (volume <= 0) return;
  const ctx = new AudioContext();
  const base = [523.25, 659.25, 783.99, 1046.5];
  const notes = tier === "legend" || tier === "gold" ? [...base, 1318.5] : base;
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const t = ctx.currentTime + i * 0.07;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.12 * volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 1);
  });
  setTimeout(() => void ctx.close(), 1800);
}

/** One card in the middle of the screen when you earn something. */
export function AchievementCelebration(): JSXElement {
  createEffect(() => {
    const c = Achievements.celebration();
    if (c === null) return;
    chime(c.achievement.tier);
    const timer = setTimeout(Achievements.dismiss, 5200);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") Achievements.dismiss();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    });
  });

  return (
    <Show when={Achievements.celebration()}>
      {(c) => {
        const a = (): Achievements.Achievement => c().achievement;
        const color = (): string => TIER_COLOR[a().tier];
        return (
          <div
            class="pointer-events-none fixed inset-0 z-[1000] grid place-items-center"
            data-ui-element="achievementCelebration"
          >
            <style>{`
              @keyframes achPop { 0% { transform: scale(.6); opacity: 0 } 60% { transform: scale(1.04); opacity: 1 } 100% { transform: scale(1) } }
              @keyframes achRing { from { stroke-dashoffset: 340 } to { stroke-dashoffset: 0 } }
              @keyframes achSpark { from { transform: rotate(var(--a)) translateY(0); opacity: 1 } to { transform: rotate(var(--a)) translateY(-130px); opacity: 0 } }
              @keyframes achShine { from { background-position: -200% 0 } to { background-position: 200% 0 } }
              @keyframes achFade { 0%, 88% { opacity: 1 } 100% { opacity: 0 } }
            `}</style>
            <button
              type="button"
              tabIndex={-1}
              class="pointer-events-auto relative grid justify-items-center gap-3 rounded-2xl bg-sub-alt px-14 py-10 text-center shadow-2xl"
              style={{
                animation:
                  "achPop .55s cubic-bezier(.2,1.4,.4,1) both, achFade 5.2s linear both",
                "box-shadow": `0 0 0 2px ${color()}, 0 20px 80px rgba(0,0,0,.5), 0 0 60px ${color()}40`,
              }}
              onClick={() => {
                Achievements.dismiss();
                void navigate({ to: "/achievements" });
              }}
            >
              <div class="relative grid h-32 w-32 place-items-center">
                <svg class="absolute inset-0" viewBox="0 0 120 120">
                  <circle
                    cx="60"
                    cy="60"
                    r="54"
                    fill="none"
                    stroke={color()}
                    style={{
                      "stroke-width": "4",
                      "stroke-linecap": "round",
                      "stroke-dasharray": "340",
                      animation: "achRing .8s .15s ease-out both",
                    }}
                    transform="rotate(-90 60 60)"
                  ></circle>
                </svg>
                <For each={[...Array(12).keys()]}>
                  {(i) => (
                    <span
                      class="absolute top-1/2 left-1/2 h-2 w-2 rounded-full"
                      style={{
                        background: color(),
                        "--a": `${i * 30}deg`,
                        animation: `achSpark .9s ${0.25 + (i % 3) * 0.05}s ease-out both`,
                        "margin-left": "-4px",
                        "margin-top": "-4px",
                      }}
                    ></span>
                  )}
                </For>
                <div class="text-5xl" style={{ color: color() }}>
                  <Fa icon={a().icon} />
                </div>
              </div>
              <div
                class="text-sm tracking-widest uppercase"
                style={{
                  color: "transparent",
                  "background-image": `linear-gradient(90deg, var(--sub-color) 30%, ${color()} 50%, var(--sub-color) 70%)`,
                  "background-size": "200% 100%",
                  "background-clip": "text",
                  animation: "achShine 2s .4s linear both",
                }}
              >
                {a().tier} achievement unlocked
              </div>
              <div class="text-4xl text-text">{a().name}</div>
              <div class="text-sub">{a().description}</div>
              <Show when={c().more > 0}>
                <div class="text-sm text-main">
                  +{c().more} more · see all achievements
                </div>
              </Show>
            </button>
          </div>
        );
      }}
    </Show>
  );
}
