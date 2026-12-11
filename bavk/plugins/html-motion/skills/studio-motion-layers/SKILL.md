---
name: studio-motion-layers
description: Build editable Studio compositions with native text, sound cues, and transparent animation layers. Use for animated Paris graphics, routes, hand-drawn caption accents, and requests for separate editable layers.
metadata:
  triggers: editable layers, animation layer, transparent overlay, paris, eiffel tower, brush underline, hand-drawn underline
---

# Studio motion layers

Call compose_studio_layers once for a composition the user wants to edit later. Give every layer a name and use absolute timeline timestamps. Omit timestamps for placement at the playhead.
List visual layers from back to front.

- For a Paris scene, use the paris HTML template. Choose scene for the tower and route together or make individual tower and route layers if independent controls are useful.
- Use native text for words the user should be able to change directly. Use brush-underline beneath caption text for a hand-drawn accent.
- Add sound cues with concise Openverse keywords. Position each cue at the moment the user requested.
- Use a reference video to infer the brief, timing, placement, and pacing. Set coordinates explicitly where a static placement fits. Use a tracking or video editing tool for requests that need moving anchors or changes to the footage.
- Report that an animation is queued. The Studio timeline reports when its render is ready.
