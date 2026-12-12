import { For, JSXElement } from "solid-js";
import { z } from "zod";

import { applyConfigFromJson } from "../../../../config/lifecycle";
import { getConfig } from "../../../../config/store";
import { SETUPS } from "../../../../constants/setups";
import { themes } from "../../../../constants/themes";
import {
  showNoticeNotification,
  showSuccessNotification,
} from "../../../../states/notifications";
import { showSimpleModal } from "../../../../states/simple-modal";
import { cn } from "../../../../utils/cn";
import { Button } from "../../../common/Button";
import { Fa } from "../../../common/Fa";
import { SearchableSetting } from "../SearchableSetting";

function myJson(): string {
  return JSON.stringify(getConfig, null, 2);
}

/** Copy someone&apos;s exact settings from their JSON, share yours, or pick a ready-made look. */
export function Setups(): JSXElement {
  return (
    <SearchableSetting
      key="setups"
      title="setups"
      description={
        <>
          Copy someone&apos;s exact settings: paste their settings JSON or load
          their .json file. Share yours the same way. The ready-made looks below
          only change colours, font, caret, sounds and what shows on screen, so
          your test settings stay as they are.
        </>
      }
      extraSearchKeywords="import export json share copy settings preset look"
      fa={{ icon: "fa-magic" }}
      inputs={
        <div class="grid grid-cols-2 gap-2">
          <Button
            text="paste json"
            fa={{ icon: "fa-paste" }}
            onClick={() => {
              showSimpleModal({
                title: "Paste settings JSON",
                class: "min-w-2xl",
                schema: z.object({ json: z.string().min(2) }),
                inputs: {
                  json: {
                    type: "textarea",
                    placeholder:
                      '{"theme": "nord", "fontFamily": "Fira_Code", ...}',
                    class: "h-50",
                  },
                },
                buttonText: "apply",
                execFn: async ({ json }) => {
                  await applyConfigFromJson(json ?? "");
                  return { status: "success", showNotification: false };
                },
              });
            }}
          />
          <input
            type="file"
            id="setupsFileInput"
            accept="application/json,.json"
            class="hidden"
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file === undefined) return;
              if (file.size > 200_000) {
                showNoticeNotification(
                  "That file is too big for a settings file",
                );
                return;
              }
              await applyConfigFromJson(await file.text());
            }}
          />
          {/* same trick as the font upload: a label opens the hidden file input */}
          <label
            // oxlint-disable-next-line react/no-unknown-property
            for="setupsFileInput"
            class="inline-flex w-full cursor-pointer items-center justify-center gap-[0.5em] rounded border-0 bg-sub-alt p-[0.5em] text-text transition-[color,background,opacity] duration-125 hover:bg-text hover:text-bg"
          >
            <Fa icon="fa-file-import" fixedWidth />
            load file
          </label>
          <Button
            text="copy mine"
            fa={{ icon: "fa-copy" }}
            onClick={() => {
              void navigator.clipboard
                .writeText(myJson())
                .then(() =>
                  showSuccessNotification("Your settings JSON is copied"),
                )
                .catch(() =>
                  showNoticeNotification(
                    "Could not copy, use download instead",
                  ),
                );
            }}
          />
          <Button
            text="download mine"
            fa={{ icon: "fa-download" }}
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([myJson()], { type: "application/json" }),
              );
              const a = document.createElement("a");
              a.href = url;
              a.download = "typotype-settings.json";
              a.click();
              URL.revokeObjectURL(url);
            }}
          />
        </div>
      }
      fullWidthInputs={
        <div class="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
          <For each={SETUPS}>
            {(setup) => {
              const t = themes[setup.theme];
              const font = (setup.config.fontFamily ?? "Roboto_Mono").replace(
                /_/g,
                " ",
              );
              const active = (): boolean =>
                getConfig.theme === setup.theme &&
                getConfig.fontFamily === setup.config.fontFamily &&
                getConfig.caretStyle === setup.config.caretStyle;
              return (
                <button
                  type="button"
                  data-setup={setup.name}
                  class={cn(
                    "grid gap-2 rounded p-4 text-left ring-4 ring-transparent transition-[box-shadow] duration-125 hover:ring-(--main)",
                    active() && "ring-(--main)",
                  )}
                  style={{ background: t.bg, "--main": t.main }}
                  onClick={() => {
                    void applyConfigFromJson(JSON.stringify(setup.config));
                  }}
                >
                  <div class="text-lg" style={{ color: t.main }}>
                    {setup.name}
                  </div>
                  <div
                    class="text-xl"
                    style={{
                      color: t.text,
                      "font-family": `"${font} Preview", "${font}", monospace`,
                    }}
                  >
                    <span>the quick </span>
                    <span style={{ color: t.sub }}>brown fox</span>
                  </div>
                  <div class="text-sm" style={{ color: t.sub }}>
                    {setup.description}
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      }
    />
  );
}
