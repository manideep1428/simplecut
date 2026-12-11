---
name: vertical-short-video
description: Prepares content for vertical short-form platforms (TikTok, Instagram Reels, YouTube Shorts). Use when the user mentions TikTok, Reels, Shorts, or vertical 9:16 video, whether they want new footage, captions, or background music.
allowed-tools: veo_video_generate caption create_music sound_effects
metadata:
  author: bavk
  version: "1.0"
  triggers: tiktok, reel, reels, youtube short, youtube shorts, vertical video, 9:16
---

# Vertical short video

Short-form platforms play 9:16 video on phones, often with the sound off, and viewers decide in the first second whether to keep watching. Pick the one tool that matches the request:

- New footage: call `veo_video_generate` with `aspectRatio` "9:16" and `durationSeconds` between 5 and 8. Start the prompt with the most eye-catching action so the first second grabs attention.
- Captions or subtitles for an existing clip: call `caption` with `wordsPerChunk` 3, because short chunks stay readable on a phone screen. Set `language` to the user's language, or "auto" if you can't tell.
- Background music: call `create_music` with `durationSeconds` 15 (or the clip length if the user gives it), `mood` "upbeat" or "energetic" unless the user asks for something else, and `tempo` between 110 and 130.
- Sound effects: use the `video-captions-and-sfx` skill to select cues and call `sound_effects` to preview or place them at the requested beats.

In live editor chat, call each matching tool when the user asks for multiple changes.
