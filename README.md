# TypoType

TypoType is an unofficial fork of [Monkeytype](https://github.com/monkeytypegame/monkeytype), the typing test by Miodec and its contributors. It is not affiliated with or endorsed by Monkeytype. All credit for the original site goes to them; this fork adds features on top and is GPL-3.0 like the original.

[![TypoType intro video](docs/media/typotype-intro-poster.png)](docs/media/typotype-intro.mp4)

Play it at **https://atuuuuuuu.github.io**. It runs entirely in the browser on GitHub Pages: no account, no server, everything is saved in your browser.

## What this fork adds

- Race mode: make a room, send the link, race friends on the same quote. Browsers connect peer to peer over WebRTC ([Trystero](https://github.com/dmotz/trystero) with public Nostr relays for the handshake), so there is no game server.
- Daily challenge: the same 30 words for everyone each day (UTC), with your best score and a daily streak.
- Shareable result card: one click copies a 1200x630 image of your result in your theme colors.
- Missed words mode: practise the words you get wrong most, in 10, 25, 50 or 100 word runs.
- Weak letters: a keyboard heatmap of your error rate per letter and a practice run built from it.
- Local history: every result saved in the browser with charts, personal bests, per-test and per-language stats, and a retry button on each result.
- Achievements and a daily streak counter.
- Unlimited saved custom themes with share codes (`typotype:name:colors`).
- Gradient backgrounds, plus the existing image upload.
- Any Google Fonts family by name, plus local font files.
- Extra caret styles (thick, glow, rainbow, dot) and sound packs (dorian, blues, japanese, lydian).
- 8 extra themes, including some that were proposed upstream and not merged.
- No ads, merch banners, notification bell or cookie popup.

## Run it locally

```
pnpm install
pnpm dev-fe
```

---

# Credits

[Montydrei](https://www.reddit.com/user/montydrei) for the name suggestion.

Everyone who provided valuable feedback on the [original Reddit post](https://www.reddit.com/r/MechanicalKeyboards/comments/gc6wx3/experimenting_with_a_completely_new_type_of/) for the prototype of this website.

All of the [contributors](https://github.com/monkeytypegame/monkeytype/graphs/contributors) have helped implement various features, add themes, fix bugs, and more.

# Support

If you wish to support further development and feel extra awesome, you can [donate](https://ko-fi.com/monkeytype), [become a Patron](https://www.patreon.com/monkeytype), or [buy a t-shirt](https://www.monkeytype.store/).
