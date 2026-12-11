---
name: doodle-video-editing
description: Design and render 6 FPS hand-drawn doodle-brush video edits, rotoscoped scribbles, line-boil typography, and tactile SFX overlays. Use when the user asks to add animated doodles, rough-pen scribbles, FlipaClip-style overlays, notebook-paper frames, or emotional hand-drawn effects to Reels, Shorts, or storytelling videos.
metadata:
  author: simplecut
  version: "1.0"
  triggers: doodle, doodles, doodle edit, scribble, scribbles, line boil, hand drawn, hand-drawn, flipaclip, rough pen, notebook paper
---

# Doodle Video Editing

Create expressive, hand-drawn doodle-brush animations over video footage using low-framerate (6 FPS) line boil, subject-anchored motion, color symbolism, and subtle foley SFX.

## When to Use

- Adding 6 FPS hand-drawn scribbles, ribbons, hearts, or thought-trails over live footage.
- Designing FlipaClip, CapCut, or After Effects workflows for doodle-style Reels and Shorts.
- Programmatically rendering rough-pen/crayon overlays and synced foley SFX in Python + FFmpeg.
- Framing horizontal clips inside lined-notebook or textured-paper vertical layouts.

## Tool Execution in Simple Cut

When applying doodle video edits directly to an active or attached clip:
- Call `veo_video_generate` with `task="edit"` and `useSourceClip=true` (without forcing a 5s duration) when synthesizing expressive 6 FPS hand-drawn doodle overlays, glowing scribble trails, line-boil typography, or emotional hand-drawn visual effects directly across the footage.
- Call `hono_media_transform` for supported file edits such as trimming clips before animation or cropping a horizontal clip to vertical.
- Call `sound_effects` with `action: "insert"` for requested pencil scribbles, paper turns, gentle pops, or muted chimes. Use the cue's timestamp and set `gainDb` between `-24` and `-18` under dialogue.
- Call `style_captions` when styling bottom-center outlined/serif captions outside the doodle regions so eyes and captions stay unobstructed.

## Core Techniques

### 1. The 6 FPS Line-Boil Principle

- **Decouple doodle FPS from video FPS:** Keep the underlying footage smooth (24-30 FPS), but update doodle strokes at **6 FPS** (every 0.167 seconds).
- **Organic jitter:** Slightly wobble control points and brush dabs on each 6 FPS step so static icons, hearts, and hand-lettered words vibrate naturally like hand-traced frames.
- **Rough-brush texture:** Avoid sterile vector lines. Sample dense spline points and stamp pressure-tapered dots with minor positional jitter and dry-brush specks.

### 2. Subject-Anchored & Audio-Driven Storytelling

- **Read the audio and gaze first:** Sync every doodle beat to spoken hooks, emotional shifts, and visual anchors (eyes, hands, flowers, mirrors, or doorways).
- **Subject-originating motion:** Draw dotted trails, gaze rays, or memory ribbons emerging directly from the subject's eyes or hands rather than floating disconnected in empty corners.
- **Color symbolism:** Assign clear emotional roles to colors:
  - Warm gold / cream: hope, memories, thoughts, sparkles, and message trails.
  - Crimson / soft pink: love, vulnerability, hearts, and floral accents.
  - Cobalt / sky blue: sorrow, overthinking, scribble clouds, and vertical rain streaks.

### 3. Signature Doodle Elements

- **Trim-path ribbons ("snakes"):** Advance the front tip of a curve while fading/erasing the tail so strokes slither around subjects.
- **Hand-lettered boil words:** Write short 1-word hooks (`HOW?`, `HURTS`, `SORROW`) with rough strokes that re-trace at 6 FPS.
- **Multiplying / drifting shapes:** Start with 1-2 small hearts or stars and spawn additional shapes drifting gently upward or outward.
- **Closing-beat accents:** When a shot ends or eyes close, trace a soft crescent arc or fading sparkle that dissolves cleanly with the final breath.

### 4. Layout & Readability

- **Protect focal points and subtitles:** Never draw over pupils or existing bottom-center captions. Keep doodles in the upper-left, upper-right, or mid-side negative space.
- **Soft glow integration:** Composite a subtle Gaussian-blurred copy (3-4 px radius, ~45% opacity) behind the crisp doodle layer so bright strokes blend naturally into warm or dark footage.
- **Notebook-paper framing (optional):** Place 16:9 clips inside a 9:16 lined-paper canvas with bold serif titles above and dark-outlined white captions below.

### 5. Tactile Foley & Audio Mixing

- **Match SFX to physical media:** Use soft pencil/crayon scribbles, paper-turn whooshes, gentle pops, and muted chimes instead of harsh digital beeps.
- **Keep SFX subordinate:** Mix foley cues gently (-18 to -24 dBFS below dialogue/music) so they enhance emotion without distracting from the voiceover.

## Implementation Paths

### Mobile / Creator Workflow (FlipaClip + CapCut / Edits)

1. Trim the base clip and lock the audio/voiceover first.
2. Import the clip into FlipaClip at **6 FPS**, enable **Onion Skin**, and draw over each beat with a Rough Pen or Crayon brush.
3. Export and composite in CapCut or Edits (add paper backgrounds, stickers, or outlined captions if needed), then layer subtle scribble/pop SFX.

### Programmatic Sandbox Workflow (Python + Pillow + OpenCV + FFmpeg)

1. Inspect the source video with `ffprobe` for exact dimensions, FPS, duration, and audio stream.
2. Generate RGBA doodle frames cached per `boil_idx = int(t * 6.0)` using Catmull-Rom splines, rough-dab rendering, and a soft glow pass.
3. Alpha-composite the 6 FPS RGBA overlay onto every source frame in OpenCV.
4. Synthesize subtle foley cues (filtered noise scribbles, soft sine-envelope pops/chimes) into a WAV track and mix with the original audio via `ffmpeg` (`amix`, `libx264`, `yuv420p`).
5. Inspect rendered preview frames with `view_file` to verify safe zones and contrast before delivering.

## Gotchas

- **Covering eyes or captions:** Always check shot framing first; doodles overlapping pupils or bottom subtitles ruin emotional delivery.
- **Too-high doodle FPS:** Updating jitter at 25-30 FPS looks like digital static instead of authentic hand-drawn animation. Lock jitter to 6-8 FPS.
- **Overpowering SFX:** Loud pops or harsh noise bursts break intimate storytelling moods. Keep scribble foley soft and sparse.
