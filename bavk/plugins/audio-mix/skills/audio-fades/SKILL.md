---
name: audio-fades
description: Fade existing music, voice, or clip audio in or out with editable volume keyframes.
allowed-tools: mix_clip_audio
metadata:
  triggers: fade audio, audio fade, fade music, fade the music, fade in audio, fade out audio, fade in the music, fade out the music, fade the audio, fade in music, fade out music
---

Use mix_clip_audio on an existing clip. Choose source audio for a separate music track,
or video for embedded clip audio. Use fade_in for the entrance and fade_out for the exit.
Omit startSeconds to anchor a fade to its corresponding edge. Default to one second.
For both edges, call once per edge and keep the two fades from overlapping.
Preserve the existing mix level. Only generate music when the user requests new music.
