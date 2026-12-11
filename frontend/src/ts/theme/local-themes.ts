import { createSignal } from "solid-js";
import { z } from "zod";
import {
  CustomThemeColors,
  CustomThemeColorsSchema,
} from "@monkeytype/schemas/configs";
import { LocalStorageWithSchema } from "../utils/local-storage-with-schema";

// unlimited named custom themes kept in the browser (upstream needs an account)

const LocalThemeSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(30),
  colors: CustomThemeColorsSchema,
});
export type LocalTheme = z.infer<typeof LocalThemeSchema>;

const themesLS = new LocalStorageWithSchema({
  key: "localCustomThemes",
  schema: z.array(LocalThemeSchema),
  fallback: [],
});

const [themes, setThemes] = createSignal<LocalTheme[]>(themesLS.get());
export { themes };

function save(next: LocalTheme[]): void {
  themesLS.set(next);
  setThemes(next);
}

export function add(name: string, colors: CustomThemeColors): LocalTheme {
  const theme = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 30) || "custom",
    colors,
  };
  save([...themes(), theme]);
  return theme;
}

export function remove(id: string): void {
  save(themes().filter((t) => t.id !== id));
}

/** A short text code with the name and the ten colors, for sharing. */
export function toCode(theme: Pick<LocalTheme, "name" | "colors">): string {
  const hex = theme.colors.map((c) => c.replace("#", "")).join("-");
  return `typotype:${encodeURIComponent(theme.name)}:${hex}`;
}

export function fromCode(
  code: string,
): Pick<LocalTheme, "name" | "colors"> | null {
  const match = /^typotype:([^:]*):([0-9a-fA-F-]+)$/.exec(code.trim());
  if (match === null) return null;
  const colors = (match[2] ?? "").split("-").map((c) => `#${c}`);
  const parsed = CustomThemeColorsSchema.safeParse(colors);
  if (!parsed.success) return null;
  let name = "imported";
  try {
    name = decodeURIComponent(match[1] ?? "") || name;
  } catch {
    // keep the default name for a broken code
  }
  return { name, colors: parsed.data };
}
