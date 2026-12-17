# Story format

The server draws scenes using the ReachMora Shorts engine. Return structured scene data only. Never write commands or Python.

- Choose a setting and sky that fit the spoken line. Keep the upper part of the frame open. Use the same clothing color across shots unless the story calls for a change.
- Use a character pose and emotion appropriate to the action, or choose none for an object close-up. The character occupies the left side when there is a prop. Keep the actor silent.
- Pick a prop only when it illustrates the speech. Build a custom object from up to six shapes if no prop fits. Shape coordinates are centers in a 1080×1920 frame, with x from 120 to 960 and y from 380 to 1190. Give width and height from 8 to 300 pixels and a #RRGGBB color. Keep all parts together and clear of the face. Set shapes to [] if unnecessary. Never leave the stage empty.
- Give a cue word from this beat for the action. Caption timing comes from the recording. Captions appear in groups of one to three words at y=1420. Keep the space below the action clear.
