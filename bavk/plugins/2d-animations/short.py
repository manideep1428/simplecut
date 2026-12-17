"""SimpleCut adapter for the ReachMora drawing engine. Input is validated scene data."""
import json
import math
import subprocess
import sys
from bisect import bisect_right

import skia
from PIL import Image
from engine import env, fx, kit, props
from render import ROOT, OUT, VIDEO, VOICE, inspect, duration, verify


def draw(canvas, i, t):
    scene = scenes[i]
    elapsed = t - scene["start"]
    setting, sky = scene["setting"], scene["sky"]
    canvas.clear(skia.ColorWHITE)
    if setting == "room":
        env.draw_room(canvas, floor_y=1160, wainscot=True)
        env.draw_window(canvas, 620, 415, 995, 870, mood=sky)
    elif setting == "paper":
        env.draw_paper_bg(canvas)
    else:
        env.draw_sky(canvas, sky, horizon=1920 if setting == "sky" else 1160, sun_moon=True, t=t)
        if setting == "hills":
            env.draw_hills(canvas, horizon=1030)
        if setting == "city":
            env.draw_city_backdrop(canvas, horizon=1160, mood=sky)
        if setting != "sky":
            env.draw_ground(canvas, horizon=1160, road=setting == "city")

    cue = scene["cue"].casefold().strip()
    start = next((c["start"] for c in transcript[i]["cues"] if cue and cue in c["text"].casefold()), scene["start"])
    action = kit.ease((t - start) / .36)
    actor = scene["pose"] != "none"
    objects = scene["prop"] != "none" or scene["shapes"]
    if actor:
        eyes, mouth, brow, tilt, _ = kit.EMOTIONS[scene["emotion"]]
        look = kit.make_look({"outfit": "hoodie", "color": scene["outfitColor"]})
        x = 303 if objects else 540
        pose = scene["pose"] if action > .3 or start <= scene["start"] else "idle"
        kit.draw_char(canvas, x, 1280, 1.15 if objects else 1.45, look,
                      face=.35 if objects else 0, eyes="closed" if t % 3.8 < .11 else eyes,
                      mouth=mouth, brow=brow, brow_tilt=tilt, arms=kit.POSES[pose],
                      bob=5 * math.sin(4 * t), tilt=2 * math.sin(elapsed * 3))
    if scene["prop"] != "none":
        props.draw_prop(canvas, scene["prop"], 770 if actor else 540,
                        833 + (1 - action) * 100 + 10 * math.sin(3 * t),
                        (1.16 if actor else 1.95) * (.77 + .23 * action), t, rot=3 * math.sin(t * 2))
    for part in scene["shapes"]:
        x, y = part["x"], part["y"] + (1 - action) * 95 + 8 * math.sin(3 * t)
        w, h, color = part["width"] / 2, part["height"] / 2, part["color"]
        if part["kind"] == "triangle":
            kit.poly(canvas, [(x, y-h), (x+w, y+h), (x-w, y+h)], color)
        else:
            shape = kit.oval if part["kind"] == "oval" else kit.rect
            shape(canvas, x-w, y-h, x+w, y+h, color)
    j = bisect_right(onsets, t) - 1
    if j >= 0 and t - onsets[j] < 2.5:
        fx.draw_caption(canvas, cues[j]["text"], t - onsets[j])


def preview():
    cols = min(6, math.ceil(math.sqrt(len(scenes))))
    sheet = Image.new("RGB", (cols * 180, math.ceil(len(scenes) / cols) * 320))
    surface = skia.Surface(180, 320)
    surface.getCanvas().scale(1 / 6, 1 / 6)
    for i, beat in enumerate(transcript):
        draw(surface.getCanvas(), i, beat["start"] * .35 + beat["end"] * .65)
        tile = Image.fromarray(surface.toarray(colorType=skia.ColorType.kRGBA_8888_ColorType))
        sheet.paste(tile, (i % cols * 180, i // cols * 320))
    sheet.save(OUT / "preview.png")


def render():
    surface = skia.Surface(kit.W, kit.H)
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgba",
           "-video_size", "1080x1920", "-framerate", str(kit.FPS), "-i", "pipe:0", "-i", str(VOICE),
           "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
           "-maxrate", "1150k", "-bufsize", "2M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
           "-movflags", "+faststart", str(VIDEO)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
        for i, beat in enumerate(transcript):
            for n in range(round(beat["start"] * kit.FPS), round(beat["end"] * kit.FPS)):
                draw(surface.getCanvas(), i, n / kit.FPS)
                process.stdin.write(surface.toarray(colorType=skia.ColorType.kRGBA_8888_ColorType).data)
        process.stdin.close()
        if process.wait():
            raise RuntimeError("Encoding failed")


if __name__ == "__main__":
    action = sys.argv[1]
    if action in ("preview", "render"):
        scenes = json.loads((ROOT / "story.json").read_text(encoding="utf8"))["scenes"]
        transcript = json.loads((ROOT / "transcript.json").read_text(encoding="utf8"))
        cues = [cue for beat in transcript for cue in beat["cues"]]
        onsets = [cue["start"] for cue in cues]
    {"inspect": inspect, "preview": preview, "render": render, "verify": verify}[action]()
