---
name: narrated-animation
description: Turn an attached MP3, WAV or M4A voiceover into a complete playable animated 2D explainer or story video. Use for making a video from speech, illustrating a recording, or adding full-length animated visuals to narration.
allowed-tools: render_narrated_animation
metadata:
  triggers: animated explainer, voiceover video, animate my audio
---

# Narrated animation

For a finished video, call render_narrated_animation with the user's visual direction in the brief. Ask for the recording if absent. Separate editable overlays belong to Studio layers.

1. Inspect the original recording. Measure the duration, detect pauses and transcribe the actual speech for each time range. If you cannot hear the source, stop and ask for it again.
2. Read references/storyboard.md. Use one illustration per timed transcript entry. The renderer owns the timestamps. Use concise labels, original illustrations and the speaker's language. Do not invent facts, numbers or quotes.
3. Inspect every scene in the contact sheet. Check legibility, contrast, timing, repetition and whether the visuals illustrate the speech. When needed, revise the affected scenes by their one-based numbers and recheck the new contact sheet before approval.
4. Render only after approval. Preserve the whole narration and verify the final audio and video streams and duration. Return the playable MP4 and report any limitation accurately.
