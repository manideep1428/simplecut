# Video effects engine

`scripts/`, `fonts/`, `models/`, `requirements.txt` and `LICENSE` are copied unchanged from
[claude-video-effects](https://github.com/Vibha-Ramprakash/claude-video-effects) by Vibha Ramprakash
(local copy: `C:\Users\saima\OneDrive\Desktop\claude-video-effects`), used under the MIT License (see `LICENSE`).

The fonts and models keep their own licences: see `fonts/*.txt` and `models/NOTICE.md`.

Not copied: the original `SKILL.md` and `README.md` (they are written for Claude Code; the Gemini
version is `../skills/video-effects/SKILL.md`), the sample videos, and `assets/preview.jpg`.

To update the engine, copy `scripts/`, `fonts/` and `models/` again from the source repo, then check
that the effect names in `../engine.ts` (`EFFECT_NAMES`, `EFFECT_ALIASES`) still match `scripts/fx.py`.
