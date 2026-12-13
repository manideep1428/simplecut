---
name: punch-in
description: Briefly zoom into a moment, hold, and restore the original framing on a timeline clip.
allowed-tools: animate_clip_zoom
metadata:
  triggers: punch in, punch-in, punch zoom, snap zoom, zoom punch
---

Call animate_clip_zoom with motion punch_in. Use the requested emphasis time as the start
in clip-local seconds. The duration includes both ramps and the hold.
Default to a single 0.8 second accent at 1.25 times the original scale.
Keep it inside the clip and ask for a timestamp if the moment cannot be identified.
The tool restores framing automatically. Avoid adding a separate pull-out.
