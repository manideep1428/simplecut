---
name: audio-ducking
description: Lower background audio under a timed phrase or voiceover and restore its level afterwards.
allowed-tools: mix_clip_audio
metadata:
  triggers: duck music, duck the music, duck audio, duck the audio, audio ducking, ducking, lower the music, lower music under
---

Call mix_clip_audio with operation duck and source audio for a separate music bed.
Provide startSeconds relative to the music clip and durationSeconds for the entire dip.
For example, a voice from timeline seconds 7 to 10 over music starting at 5 needs startSeconds 2
and durationSeconds 3. Default to a 12 dB reduction. The tool handles both ramps.
Ask for the interval if it is missing and the dialogue timing is unknown.
Never duck a combined dialogue and music track to isolate the voice.
