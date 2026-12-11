---
name: video-effects
description: Adds any of 42 face-tracking visual effects to a talking-head video (orbit, spotlight, glass widgets, timeline, checklist, headline wall, comment box, phone fan, liquid glass graph, match-cut, iPhone toggles, LED sign and more). Effects follow the speaker's face and can sit behind their head. Use when the user types /effects, names one of the effects, or asks to add an effect, punch-in, zoom, colour grade, sticker, stamp or animated text to their video.
allowed-tools: video_effects
license: MIT (based on claude-video-effects by Vibha Ramprakash)
metadata:
  author: bavk
  version: "1.0"
  triggers: /effects, video effect, video effects, locked-on, lean-in, backdrop-word, glitter-spotlight, the-bill, comment-box, pause-point, reel-frame, shortcut-rain, reject-stamp, countdown-flip, rabbit-hole, cover-star, glass-widgets, red-collage, split-headline, pastel-word, check-pills, headline-box, profile-wall, tier-list, broll-split, phone-fan, dot-reveal, headline-wall, liquid-glass-graph, carousel-spin, match-cut, apple-toggles, led-sign, slow-push
---

# Video effects (42 starter effects by @vibha.in.progress)

Call `video_effects` once with every effect the user asked for in `effects`, in the order they asked.

## Fill in each effect
- `fx`: the effect name from the table below. Match the user's words to the closest effect.
- Timing, pick one:
  - The user gives seconds ("from 3 to 6 seconds"): set `start` and `end`.
  - The user says "when I say X" or "on the word X": set `atWord` to that word or phrase, exactly as spoken, and `duration` (default 2.5). The server finds the exact second.
  - "for the first 3 seconds": `start` 0, `end` 3.
  - No timing at all: leave out `start`, `end` and `atWord`; the effect runs for the whole clip.
- Short windows look best: 1.5 to 4 seconds per effect.
- `text`: the main text. Join several lines or items with `|`.
- `options`: any other option from the table, as `"key=value"` strings, e.g. `["color=#FF453A", "zoom=1.3"]`. Colours are hex. Only set options the user asked for or that the effect clearly needs.
- `quality`: "4k" only if the user asks for 4K; otherwise leave it out.

## The 42 effects
| `fx` | What it does | Options (all optional) |
|---|---|---|
| `noise` | Reels pile up behind your head, one every quarter second | `size` |
| `lineup` | Numbered tiles fan out in an arc above your head | `text` (tile names joined with `\|`) |
| `locked-on` | Corner brackets snap onto your face, the camera follows you | `zoom` (default 1.35), `text` (tag) |
| `orbit` | Reels circle your head: in front at the bottom, behind at the top | `count`, `speed`, `size` |
| `lean-in` | A fast punch-in on one word | `zoom` (default 1.45, max 2), `speed` |
| `backdrop-word` | A giant word drops in behind you | `text`, `color`, `font` (`bold` or `serif`) |
| `spotlight` | Kills the lights, keeps you lit | `text` (glowing word behind you), `color`, `push` |
| `the-bill` | Prints instructions like a receipt into the wall above your head | `text` (lines joined with `\|`) |
| `moody` | A moody colour grade | `grade` (`moody`, `bw`, `warm`, `cool`, `pop`) |
| `swipe` | A before and after slider sweeps across you | `grade` (the "after" look) |
| `todo` | A checklist card beside your head ticks off as you talk | `text` (items with `\|`), `ticks` (video seconds with `\|`), `title` |
| `comment-box` | An Instagram comment bar types a word and posts it | `text` (default EFFECTS) |
| `tap` | A Follow button pops up and flips to Following | `at` (video second of the flip), `x`, `y` (0 to 1), `color` |
| `pause-point` | Freezes the frame and points at you with a hand-drawn arrow | `text` (label), `color`, `label_x` |
| `uninstall` | A glitchy uninstall bar breaks the frame apart | `text` |
| `reel-frame` | The video shrinks into an Instagram reel card | `text` (handle) |
| `shortcut-rain` | Keyboard keys rain down behind you | `text` (keys with `\|`), `count` |
| `reject-stamp` | A big red stamp slams onto the screen | `text`, `color`, `angle`, `y` |
| `countdown-flip` | A 3, 2, 1 flip clock above your head | `from` |
| `rabbit-hole` | The frame tunnels into itself, spinning | `ratio`, `speed`, `spin` |
| `cover-star` | You become a magazine cover, title behind your head | `text` (title), `lines` (with `\|`), `issue`, `color` |
| `scribble` | Marker doodles draw themselves around you | `text` (label), `color` |
| `glass-widgets` | Frosted glass widgets float around your head, plus an Edited by Claude pill | `text` (big number), `name`, `handle`, `look` (`simple` for 3 widgets) |
| `red-collage` | Black and white you, a giant red word behind, three lines slam in | `text` (red word), `lines` (with `\|`), `tag` |
| `split-headline` | A headline card slides down and pushes you to the bottom half | `text` (lines with `\|`), `hl` (highlighted word), `pill` |
| `pastel-word` | Lavender room, giant word behind you, a profile card gets followed | `text`, `name`, `handle` |
| `check-pills` | Grid-paper room, reel boards behind you, a cursor clicks blue pills | `text` (pills with `\|`) |
| `timeline` | Dark red film grade with an editing timeline, REC timecode and glowing playhead | `text` (title), `sub`, `tc` |
| `headline-box` | A punch-in with a two-line headline, the second line in a white box | `text` (lines with `\|`), `zoom` |
| `profile-wall` | A reels grid fills the wall behind you while a counter ticks up | `count`, `label` |
| `tier-list` | A tier list drops in and Claude flies into S tier | `title`, `item`, `others` |
| `broll-split` | B-roll on top with a price-tag sticker, you below | `text` (tag) |
| `phone-fan` | Reels fan out like a hand of phones under a headline | `text` (lines with `\|`) |
| `dot-reveal` | The shot builds out of glowing dots, then snaps to the full picture | `color`, `cell` |
| `headline-wall` | Headlines pile up behind your head, then a total pops in front | `text` (`headline::meta\|...`), `total`, `label` |
| `checklist` | A Claude task list under your chin: each step spins, then ticks green | `text` (`step::meta\|...`), `title` |
| `liquid-glass-graph` | A liquid glass card under your chin: a graph climbs while the number counts up | `text` (label), `from`, `to` (e.g. `197K`, `59%`), `color` |
| `carousel-spin` | Reels spin around you in a 3D carousel, then slow to a stop | `count`, `size`, `turns` |
| `match-cut` | News pages cut on one word, locked in a red box behind your head | `text` (the word, default Claude), `color` |
| `apple-toggles` | An iPhone settings card flips its switches on, one line at a time | `text` (rows with `\|`), `ticks` (seconds with `\|`), `color` |
| `led-sign` | The lights drop and a glowing LED sign types itself out behind you | `text` (lines with `\|`), `color`, `push` |
| `slow-push` | A slow cinematic push-in while the room melts out of focus | `zoom` (default 1.6), `blur` |

Effects that show reels or b-roll (`noise`, `orbit`, `carousel-spin`, `check-pills`, `profile-wall`, `phone-fan`, `broll-split`, `timeline`) use frames from the user's own video.

**Named looks** (same effect, fancier look):
- `glitter-spotlight`: `spotlight` with golden rays, sparkles and a big gold word. Options: `text`, `color`, `push`.
- `cover-star` with `look=editorial`: warm film look, serif masthead, elegant cover lines. Options: `text`, `issue`, `lines`, `right`, `color`, `accent`.
- `liquid-glass-graph` with `look=bento`: the graph moves to a glass screen behind the head, with bento tiles in front. Options: `text`, `from`, `to`, `donut` (`29%::label`), `kpi` (`672K::label`), `bars` (`197|140|124::label`).
- `apple-toggles` sits above the head by default; `pos=below` puts the card under the chin.

## Rules
- Never cover the face. Effects already go behind the person or avoid the face; keep text short so it fits.
- Effects run in the order listed. Put camera effects (`locked-on`, `lean-in`, `spotlight`, `slow-push`) first when they overlap others.
- `zoom` never goes past 2.
- Charts, counters and headlines should use the user's real numbers and words. If the user gives their name or @handle, pass it as `name` and `handle`.
- This skill adds visuals only. Captions and music are separate requests.

## Example
User: "/effects spotlight when I say 'kill the lights' with the word FOCUS behind me, then orbit from 10 to 13 seconds"

```json
{"effects": [
  {"fx": "spotlight", "atWord": "kill the lights", "duration": 3, "text": "FOCUS"},
  {"fx": "orbit", "start": 10, "end": 13}
]}
```
