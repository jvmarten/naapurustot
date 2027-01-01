# Social videos

Vertical countdown videos for Instagram Reels and TikTok: one 1080×1920 file for both, 30 fps, 20.7 s.
Not part of the site or of any build. First one: "Missä on Suomen kalleimmat neliöt?" (1.1.2027).

```bash
node scripts/social-video/prepare.mjs --rank property_price_sqm   # the real top 12 (--asc for the lowest)
bash scripts/social-video/make.sh kalleimmat-neliot               # everything, a few minutes
```

Output goes to `scripts/cache/social-video/<topic>/` (git-ignored). Don't commit finished videos.
Needs ffmpeg, Playwright's Chromium, the Inter font on the system, and network for map tiles and three.js.

## A new video

1. Rank the property, show the owner the top with source and year, and point out ties and oddities before rendering.
2. Copy `topics/kalleimmat-neliot.json`. `areas` are ranks 1–9 with their display names; `prepare.mjs` stops if
   the order differs from the data. A `*` in `intro` makes a line yellow. Leave `gull` out.
3. Check stills (`render.mjs <topic> test 0.9,3.4,8.1,17.5`), then run `make.sh`.

Everything so far is in central Helsinki. For areas around Finland, `scene.html` needs other camera moves
(zoom is held between 13.03 and 15.1) and `prepare.mjs` a buildings box per area instead of one.

## What the owner has settled

- Countdown 9 to 2. Number one is never named: the last list shows "???" and its value. The row at the bottom reads 9…1.
- Little text: the opening question, then rank, postal code, name, value. No heading, source or call to action.
- Text inside x 120–960, y 250–1440, and x ≤ 880 below y 720 (both apps' buttons). `measure` checks every frame.
  The map fills the frame, no fades at the edges.
- 3D buildings, drawn 1.9 times their height, the area's own turning yellow.
- Sound: one bowl strike, a marimba note per reveal, a quiet soft swoosh. No synthetic bells.
- One small hidden detail at most, realistic and low-key: no cartoon, no zoom, no pause. The gull is the first video's.
- Captions are dry: no emojis, no "kommentoi". They must carry the source and year and "Kartta © OpenStreetMap",
  because the video carries neither. Hashtags: `#naapurustot #asunnot #suomi`. The answer is pinned the next day.
- Measured data only, never `*_est`, and nothing that mocks poverty, crime or origin.
- Rank every area with a value. A minimum number of residents once dropped Kaartinkaupunki from the list.

## Sounds

`sounds/` from Freesound, all CC0: `gull-call` (freesound.org/s/263786), `gull-trill` (75195), `wing-flap` (414671),
`thud` (882289), `bowl` (879800, its uneven ring smoothed). `marimba.flac` is played with the FluidR3 soundfont (MIT),
program 12, notes 60 62 64 65 67 69 70 71 at 2.15 s + 1.7 s each. The swoosh is made in `sound.mjs`.
