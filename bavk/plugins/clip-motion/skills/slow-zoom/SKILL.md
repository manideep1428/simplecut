---
name: slow-zoom
description: Add a gradual push-in or pull-out using editable scale keyframes on an existing video or photo.
allowed-tools: animate_clip_zoom
metadata:
  triggers: slow zoom, zoom in, zoom out, push in, push-in, pull out, pull-out, ken burns
---

Use animate_clip_zoom once per requested camera move on an existing timeline clip.
Choose push_in to grow from the original framing or pull_out to start closer and return to it.
Use a factor of 1.12 for a subtle move or convert a requested 20% increase to 1.2.
Omit timing for the full clip. Convert absolute timeline times to seconds from the clip start.
For a brief emphasis that returns to the original framing, use punch_in instead.
If the user asks for new footage, keep the camera direction in the generation prompt.
