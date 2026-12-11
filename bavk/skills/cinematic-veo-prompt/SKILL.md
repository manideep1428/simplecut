---
name: cinematic-veo-prompt
description: Turns a short video idea into a detailed, shot-ready prompt for Google Veo and picks the duration and aspect ratio. Use when the user wants new footage, a scene, a b-roll shot, or an animated clip and describes it in only a few words.
allowed-tools: veo_video_generate
metadata:
  author: bavk
  version: "1.0"
---

# Cinematic Veo prompt

Call `veo_video_generate` once. Rewrite the user's idea into the `prompt` argument, covering these points in order:

1. Subject and action: who or what is on screen and what it does.
2. Setting and time of day.
3. Camera: shot size (wide, medium, close-up) and movement (static, slow dolly-in, drone orbit, handheld).
4. Lighting and mood (golden hour, neon night, soft overcast).
5. Visual style (photorealistic, 35mm film, anime, claymation), only if the user implies one.

Keep the prompt under 80 words. Keep every detail the user gave and only add what is needed to cover the points above. Don't add on-screen text, logos, or real people's names unless the user asked for them.

Arguments:

- `aspectRatio`: "9:16" if the user mentions vertical, phone, story, reel, TikTok, or Shorts. Otherwise "16:9".
- `durationSeconds`: 5 by default. Use 8 for slow establishing shots. Never more than 8.

## Example

User: "a fox in snow"

- `prompt`: "A red fox trots through fresh powder snow in a quiet pine forest at dawn. Low-angle tracking shot following the fox, soft pink morning light, breath visible in the cold air, photorealistic, shallow depth of field."
- `aspectRatio`: "16:9"
- `durationSeconds`: 5
