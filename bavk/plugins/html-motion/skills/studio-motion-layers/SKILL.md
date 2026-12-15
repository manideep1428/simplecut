---
name: studio-motion-layers
description: Build timed 2D visuals, animated overlays and editable scenes from speech, music, video or a written brief. Combine native text, shapes, transparent animation templates and optional sound cues on separate tracks.
allowed-tools: compose_studio_layers
metadata:
  triggers: editable layers, animation layer, transparent overlay, paris, eiffel tower, brush underline, hand-drawn underline
---

# Studio motion layers

Call compose_studio_layers for a composition the user wants to edit later. Give every layer a name and use absolute timeline timestamps. Omit timestamps for placement at the playhead.
List visual layers from back to front.

- For narration, listen to the supplied audio and divide it into short visual beats. Match the timing and meaning of each phrase. Keep the original narration in place and use absolute start times.
- Use supplied word timings when available. If the source is missing or unclear, ask for it before claiming synchronization. Add captions only when requested.
- Use only the template IDs, parts, shapes and controls listed by the current tool. Prefer native text and graphics for other visuals. Explain any requested animation the editor cannot create.
- Each call can prepare up to 12 layers. Plan separate calls for longer sequences and retain absolute timestamps across them.

- For a Paris scene, use the paris HTML template. Choose scene for the tower and route together or make individual tower and route layers if independent controls are useful.
- Use native text for words the user should be able to change directly. Use brush-underline beneath caption text for a hand-drawn accent.
- Add sound cues with concise Openverse keywords. Position each cue at the moment the user requested.
- Use a reference video to infer the brief, timing, placement, and pacing. Set coordinates explicitly where a static placement fits. Use a tracking or video editing tool for requests that need moving anchors or changes to the footage.
- Report that an animation is queued. The Studio timeline reports when its render is ready.
