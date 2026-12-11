import { KnownFontNameSchema } from "@monkeytype/schemas/fonts";
import { createEffect, createResource, JSXElement, Show } from "solid-js";

import { getConfig } from "../../config/store";
import { getFontPreview } from "../../states/font";
import fileStorage from "../../utils/file-storage";
import { getLanguage } from "../../utils/json-data";
import { replaceUnderscoresWithSpaces } from "../../utils/strings";

const LOCAL_FONT_NAME = "LOCALCUSTOM";

/** Sets `--font` from the config, the commandline preview or the uploaded local font. */
export function Font(): JSXElement {
  const [localFont] = createResource(
    () => fileStorage.track("LocalFontFamilyFile"),
    async () => fileStorage.getFile("LocalFontFamilyFile"),
  );
  const [language] = createResource(() => getConfig.language, getLanguage);

  createEffect(() => {
    // the preview wins over the local font, which wins over the config
    const font =
      getFontPreview() ??
      (localFont() !== undefined ? LOCAL_FONT_NAME : getConfig.fontFamily);
    const preferred = language()?.preferredFont;

    const fonts = [
      `"${replaceUnderscoresWithSpaces(font)}"`,
      preferred !== undefined
        ? `"${replaceUnderscoresWithSpaces(preferred)}"`
        : undefined,
      '"Roboto Mono"',
      '"Vazirharf"',
      "monospace",
    ].filter((it) => it !== undefined);

    document.documentElement.style.setProperty("--font", fonts.join(","));
  });

  // a font name we do not ship: try Google Fonts (installed fonts still win)
  const googleFont = (): string | undefined => {
    const name = getConfig.fontFamily;
    if (localFont() !== undefined) return undefined;
    if (KnownFontNameSchema.safeParse(name).success) return undefined;
    return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(
      replaceUnderscoresWithSpaces(name),
    )}&display=swap`;
  };

  return (
    <>
      <Show when={googleFont()}>
        {(href) => <link rel="stylesheet" href={href()} />}
      </Show>
      <Show when={localFont()}>
        {(url) => (
          <style>{`
          @font-face {
            font-family: ${LOCAL_FONT_NAME};
            src: url(${url()});
            font-weight: 400;
            font-style: normal;
            font-display: block;
          }`}</style>
        )}
      </Show>
    </>
  );
}
