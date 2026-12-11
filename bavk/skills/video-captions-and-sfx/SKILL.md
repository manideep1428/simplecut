---
name: video-captions-and-sfx
description: Design, audit, and specify video captions, typography, mixed-color hierarchies, and caption sound effects (SFX) across diverse editing styles. Use when the user asks to plan, critique, match, or generate caption styles, subtitle formatting, kinetic typography, or caption-synced audio/SFX for Reels, Shorts, TikToks, vlogs, podcasts, or cinematic videos.
metadata:
  author: simplecut
  version: "1.0"
  triggers: caption, captions, subtitle, subtitles, transcribe, transcription, kinetic typography, caption style, sound effect, sound effects, sound-effects, sfx, foley, openverse, multiple colors, rainbow captions, podcast captions, vlog captions, scrapbook captions, cinematic captions
---

# Video Captions and Sound Effects

Design cohesive, readable video captions and matching sound effects (SFX) tailored to the video's genre, pacing, and platform.

## When to Use

- Analyzing or critiquing captions and SFX in reference videos.
- Designing a caption style guide (fonts, color hierarchy, placement, animation) for a new video or series.
- Selecting and gain-staging SFX for captions, pop-ups, and visual overlays.
- Auditing mobile readability, contrast, and platform safe zones.

## Tool Execution in Simple Cut

Always apply caption changes directly on the live timeline instead of only describing them:
- Call `caption` when transcribing speech into new time-aligned subtitle cues. Pass `styleArchetype` (`podcast`, `vlog`, `scrapbook`, `cinematic`, `kinetic`, or `documentary`) matching the video's genre.
- Call `style_captions` to apply typography, presets (`hormozi`, `mrbeast`, `karaoke`, `tiktok-bounce`, `neon`, `minimal`, `clean-subtitle`), `multiColorWords`, `rotatingHighlightColors`, safe-zone positions, font size, or animations directly to the timeline.
- Use `sound_effects` to source audio from Openverse. For previews or recommendations, set `action: "search"`. For placement, set `action: "insert"` and call once per cue with short search keywords and its timeline `startSeconds`. Omit the timestamp to use the playhead. Use the archetype below to select the sounds when the user leaves that decision to you. For subtle caption accents, set `gainDb` between `-24` and `-18`, unless the user specifies another level.

## Style Archetypes

Choose one primary archetype based on the video's tone and pacing, or blend elements intentionally without breaking visual hierarchy.

| Archetype | Typography & Color Hierarchy | Placement & Motion | Caption SFX Profile | Simple Cut Preset / Config |
| :--- | :--- | :--- | :--- | :--- |
| **High-Retention Podcast / Talking Head** | Bold sans-serif base (white); high-contrast accent color (red, yellow, cyan) for stakes; italic serif for punchlines | Eye-level center; 1-4 words per beat; snappy pop-in and scale-up on key phrases | Subtle percussive pops, crisp clicks, low-end hits on emphasis words, risers into beat drops | `presetId: "hormozi"`, `wordsPerCaption: 3`, `y: 0.72`, `animation: "pop"`, `highlightMode: "active-word"` |
| **Fast-Paced Editorial Vlog** | Tight-tracked geometric sans-serif; 2-tone mix (white filler + pastel/cream emphasis scaled larger) | Center or upper-middle third; rapid cut-ins synced tightly to speech cadence | Minimal word SFX; rely on music beat and soft transition whooshes on scene cuts | `presetId: "tiktok-bounce"`, `fontFamily: "Poppins"`, `wordsPerCaption: 2`, `y: 0.68`, `animation: "bounce"` |
| **Aesthetic / Scrapbook / Intro** | Classic serif base + script/cursive italic for emotional hooks + pastel sans for collage/card frames | Centered or pinned inside photo/scrapbook frames; gentle pop or smooth fade-in | Diegetic UI sounds only: camera shutters, soft card pops, gentle chimes on overlays | `fontFamily: "Playfair Display"`, `textColor: "#FFFDF7"`, `highlightColor: "#F9A8D4"`, `y: 0.5`, `animation: "fade"` |
| **Cinematic / Storytelling** | Monospaced typewriter or thin serif in warm gold/off-white with soft glow | Bottom-center letterbox zone; calm phrase-by-phrase dissolve matching dialogue | Zero UI/pop SFX on captions; use diegetic foley (phone tones, footsteps) and score | `presetId: "clean-subtitle"`, `wordsPerCaption: 6`, `y: 0.82`, `animation: "fade"`, `highlightMode: "none"` |
| **Kinetic Explainer / Motion** | Heavy display sans paired with clean body sans; 2-3 semantic brand colors | Full-frame dynamic grid; directional slides, masked reveals, and rhythmic bounce | Crisp UI clicks, swooshes, mechanical ticks, and risers synced to motion keyframes | `presetId: "mrbeast"`, `multiColorWords: true`, `rotatingHighlightColors: ["#FACC15", "#22C55E", "#38BDF8"]`, `wordsPerCaption: 3`, `animation: "bounce"` |
| **Minimalist Documentary** | Clean neutral sans-serif in off-white on a subtle dark scrim or soft shadow | Lower-third safe zone; simple 1-2 line cuts with zero bounce | Silent captions; prioritize clean dialogue, room tone, and natural ambient audio | `presetId: "minimal"`, `wordsPerCaption: 5`, `y: 0.80`, `animation: "none"`, `highlightMode: "none"` |

## Core Workflow

### 1. Match Style to Pacing and Intent

- Identify the primary goal: retention and energy (Podcast/Kinetic), personal connection (Vlog/Scrapbook), or immersion (Cinematic/Documentary).
- Avoid mixing incompatible motion and audio: never put loud cartoon pops on slow, emotional dialogue, and never use slow dissolves on rapid-fire hooks.

### 2. Build Typography and Mixed-Color Hierarchy

- **Limit colors to 2-3 roles:** Assign one base color for neutral words (usually white or warm off-white), one accent color for key hooks or stakes, and an optional third style (such as italic serif or all-caps) for emotional punchlines.
- **Keep word counts tight:** Display 1-4 words per beat for fast-paced social clips, or 1-2 short lines for cinematic/documentary subtitles.
- **Enforce contrast:** Ensure text remains readable over both bright skies/walls and dark wood/shadows. Add a subtle dark drop shadow (20-35% opacity, soft blur) or a faint dark scrim behind colored accent words (especially red, blue, or pastel text, which lose luminance faster than white).

### 3. Enforce Mobile Safe Zones

- Keep captions away from platform UI overlays: avoid the bottom 20% (captions/descriptions), right 15% (like/comment/share buttons), and top 12% (status bar/search).
- Maintain at least a 5-8% horizontal margin on both left and right edges so wide words never clip off-screen.
- Keep a minimum font size floor for filler lines so viewers do not squint when scale jumps between small context words and large hook words.

### 4. Layer Caption Sound Effects with Restraint

- **Reserve SFX for peaks:** Trigger SFX only on key emphasis words, UI card pop-ups, photo collages, or major topic shifts (roughly every 2-5 seconds max in energetic edits). Putting a pop on every single word causes listener fatigue.
- **Match texture to visuals:** Use organic, soft textures (shutter clicks, paper/card flips, muted wood taps) for aesthetic/vlog edits, and sharper digital textures (sub-bass hits, crisp clicks, short whooshes) for podcast/explainer edits.
- **Gain-stage below dialogue:** Keep caption SFX subtle (-18 dBFS to -24 dBFS relative to speech, or roughly 12-18 dB quieter than the main voice) and roll off harsh high frequencies if they clash with vocal sibilance.

### 5. Run a Final Design Audit

- Scrub through the timeline on a phone-sized preview and check every bright and dark scene transition for contrast drops.
- Verify that no long word clips past the horizontal safe margin.
- Listen once with eyes closed: if the SFX distract from the spoken message or feel repetitive, cut half of them and lower the remaining ones by 3-6 dB.

## Gotchas

- **SFX fatigue:** Over-syncing pops and whooshes to every caption cut makes the edit feel noisy and amateurish. Less is more.
- **Low-luminance accent colors:** Pure red or saturated purple text on dark backgrounds disappears on dimmed phone screens without a subtle outer glow, shadow, or brighter tint.
- **Inconsistent safe margins:** Center-aligned captions that scale up dynamically can push long words off the screen edges unless horizontal padding is locked.
- **Genre mismatch:** Adding bouncy social-media captions to a serious cinematic scene breaks emotional immersion immediately.
