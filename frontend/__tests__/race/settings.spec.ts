import { describe, expect, it } from "vitest";

import {
  parseConfig,
  plainText,
  wordsPassage,
} from "../../src/ts/race/protocol";

// deterministic stand-in for Math.random
const seq = (...xs: number[]): (() => number) => {
  let i = 0;
  return () => xs[i++ % xs.length] as number;
};

describe("plainText", () => {
  it("drops punctuation and capitals", () => {
    expect(plainText("Hello, World! It's   fine.")).toBe(
      "hello world its fine",
    );
    expect(plainText("¿Qué tal?")).toBe("qué tal");
  });
});

describe("wordsPassage", () => {
  const list = ["alpha", "beta", "gamma", "delta"];
  const off = { punctuation: false, numbers: false };

  it("gives the asked word count of plain list words", () => {
    const words = wordsPassage(list, 20, off).split(" ");
    expect(words).toHaveLength(20);
    for (const w of words) expect(list).toContain(w);
  });

  it("never puts a word right after itself", () => {
    const words = wordsPassage(list, 50, off).split(" ");
    for (let i = 1; i < words.length; i++) {
      expect(words[i]).not.toBe(words[i - 1]);
    }
  });

  it("capitalizes sentence starts and ends with a period", () => {
    const text = wordsPassage(list, 10, { punctuation: true, numbers: false });
    expect(text).toMatch(/^[A-Z]/);
    expect(text).toMatch(/\.$/);
    const words = text.split(" ");
    for (let i = 1; i < words.length; i++) {
      if (/[.?!]$/.test(words[i - 1] as string)) {
        expect(words[i]).toMatch(/^[A-Z]/);
      }
    }
  });

  it("mixes in numbers only when asked", () => {
    // 0.1 < 0.15 makes every word a number
    const nums = wordsPassage(
      list,
      5,
      { punctuation: false, numbers: true },
      seq(0.1, 0.5, 0.3),
    );
    expect(nums.split(" ").every((w) => /^\d+$/.test(w))).toBe(true);
    expect(wordsPassage(list, 30, off)).not.toMatch(/\d/);
  });
});

describe("parseConfig", () => {
  const base = {
    name: "r",
    language: "english",
    length: "short",
    isPublic: true,
  };

  it("gives rooms from older versions the default settings", () => {
    expect(parseConfig(base)).toEqual({
      ...base,
      mode: "quote",
      punctuation: true,
      numbers: false,
    });
  });

  it("keeps valid settings and ignores bad ones", () => {
    const c = { ...base, mode: "words", punctuation: false, numbers: true };
    expect(parseConfig(c)).toEqual(c);
    expect(parseConfig({ ...base, mode: "zen", numbers: "yes" })).toMatchObject(
      {
        mode: "quote",
        numbers: false,
      },
    );
  });
});
