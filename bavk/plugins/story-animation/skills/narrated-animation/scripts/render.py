"""SimpleCut narrated scenes. Only fixed commands and data files cross the workspace boundary."""
import json
import math
import re
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "out"
VOICE, VIDEO = ROOT / "voice", OUT / "story.mp4"
FPS, WIDTH, HEIGHT = 24, 1280, 720
PALETTES = {
    "paper": ("#FAF3DF", "#192E38", "#EC623E", "#52B5A0", "#FFD05C"),
    "midnight": ("#101D37", "#FFF5D6", "#FF8061", "#56CABA", "#FFE57C"),
    "coral": ("#FFB394", "#311D37", "#BF3855", "#328688", "#FFE487"),
}


def probe(path):
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)
    ])
    return json.loads(raw)


def duration():
    data = probe(VOICE)
    stream = next(s for s in data["streams"] if s["codec_type"] == "audio")
    return float(stream.get("duration") or data["format"]["duration"])


def inspect():
    length = duration()
    pauses = []
    if 1 <= length <= 180:
        # A scene can cut on the onset after a natural pause. Audio without
        # pauses still gets bounded windows spanning the full recording.
        result = subprocess.run([
            "ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-i", str(VOICE),
            "-vn", "-af", "silencedetect=noise=-35dB:d=0.21", "-f", "null", "-"
        ], capture_output=True, check=True, text=True)
        pauses = [round(float(t), 3) for t in re.findall(r"silence_end: ([0-9.]+)", result.stderr)]
    print(json.dumps({"duration": length, "pauses": pauses}))


@lru_cache(maxsize=80)
def font(size):
    for name in ("DejaVuSans-Bold.ttf", "arialbd.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def lines_for(draw, text, size, width, limit):
    # Wrap by measured width, including long words and languages without spaces.
    for pts in range(size, 15, -2):
        face = font(pts)
        lines, line = [], ""
        for char in text:
            if draw.textlength(line + char, font=face) > width:
                split = line.rfind(" ")
                if split > 0:
                    lines.append(line[:split])
                    line = line[split + 1:]
                else:
                    lines.append(line)
                    line = ""
            line += char
        lines.append(line.strip())
        if len(lines) <= limit:
            return "\n".join(lines), face
    raise ValueError("Scene lettering is too long")


@lru_cache(maxsize=2)
def backdrop(index):
    scene = STORY[index]
    base, ink, red, mint, sun = PALETTES[scene["palette"]]
    image = Image.new("RGB", (WIDTH, HEIGHT), base)
    draw = ImageDraw.Draw(image)
    draw.line((76, 88, 1204, 88), fill=ink, width=3)
    draw.text((76, 44), f"{index + 1:02}   /   {len(STORY):02}", font=font(23), fill=ink)
    for x in range(710, 1200, 32):
        for y in range(142, 625, 32):
            draw.ellipse((x, y, x + 2, y + 2), fill=mint)
    title, title_face = lines_for(draw, scene["title"], 70, 566, 3)
    body, body_face = lines_for(draw, scene["caption"], 32, 558, 3)
    draw.multiline_text((76, 188), title, font=title_face, fill=ink, spacing=10)
    draw.rounded_rectangle((76, 445, 180, 456), radius=5, fill=red)
    draw.multiline_text((76, 490), body, font=body_face, fill=ink, spacing=9)
    return image


def frame(index, t):
    scene = STORY[index]
    base, ink, red, mint, sun = PALETTES[scene["palette"]]
    img = backdrop(index).copy()
    d = ImageDraw.Draw(img)
    phase = t * math.tau
    ease = 1 - (1 - t) ** 3
    lift = 10 * math.sin(phase)
    cx, cy = 948, 377
    dark = "#172036"

    def disk(x, y, r, color):
        d.ellipse((x - r, y - r, x + r, y + r), fill=color, outline=dark, width=6)

    def line(points, color=ink, width=7):
        d.line(points, fill=color, width=width, joint="curve")

    kind = scene["motif"]
    if kind in ("city", "sunrise"):
        disk(805 + 210 * t, 422 - 178 * ease, 98, sun)
        if kind == "city":
            for j, height in enumerate((190, 300, 135, 206, 260, 155)):
                x = 702 + 82 * j
                y = 547 - height * max(0, min(1, ease * 1.6 - j * 0.085))
                d.rounded_rectangle((x, y, x + 86, 559), 7, fill=[mint, red, base][j % 3], outline=dark, width=6)
                for row in range(int((547 - y) / 44)):
                    for col in range(2):
                        a, b = x + 15 + 30 * col, y + row * 44 + 14
                        d.rectangle((a, b, a + 21, b + 20), fill=sun if (row + col + j) % 3 else dark)
        else:
            for j, color in enumerate((mint, red, sun)):
                pts = [(x, 390 + j * 63 + 37 * math.sin(x / 95 + phase * .25 + 2 * j)) for x in range(697, 1198, 5)]
                d.polygon(pts + [(1192, 572), (697, 572)], fill=color)
                line(pts, dark)
            for j in range(3):
                x, y = 719 + t * 218 + j * 72, 184 + j * 24 + lift
                line([(x - 19, y), (x, y + 10), (x + 19, y)], ink, 5)
        line([(685, 576), (1210, 576)])
    elif kind == "climb":
        for j in range(5):
            x, y = 714 + 94 * j, 500 - j * 67
            d.rounded_rectangle((x, y, x + 82, 582), 7, fill=mint if j < 4 else sun, outline=dark, width=6)
        p = min(4, t * 5)
        disk(755 + 94 * p, 465 - 67 * p - 60 * abs(math.sin(math.pi * p)), 33, red)
    elif kind == "orbit":
        for j, r in enumerate((134, 208)):
            d.ellipse((cx-r, cy-r, cx+r, cy+r), outline=ink, width=4)
            a = phase * (1 if j else -1) + j
            disk(cx + r * math.cos(a), cy + r * math.sin(a), 37, (red, mint)[j])
        disk(cx, cy, 75 + lift, sun)
    elif kind == "speaker":
        x, y = cx + 20 * math.sin(phase), 310 + lift
        d.rounded_rectangle((762, 426, 1134, 582), 70, fill=mint, outline=dark, width=8)
        disk(x, y, 146, sun)
        for offset in (-52, 52):
            if .45 < t < .49:
                line([(x+offset-14, y), (x+offset+14, y)], dark)
            else:
                disk(x+offset, y, 13, dark)
        h = 7 + abs(math.sin(phase * 6)) * 17
        d.ellipse((x-32, y+58-h, x+32, y+58+h), fill=dark)
        disk(1122, 205-lift, 46, red)
        disk(1088, 255-lift, 14, red)
    else:
        for j in range(9):
            a = j * math.tau / 9 + t * .5
            r = 202 + 13 * math.cos(phase * 2 + j)
            line([(cx + k * math.cos(a), 339 + k * math.sin(a)) for k in (171, r)], ink, 10)
        disk(cx, 339, 138 + lift, sun)
        line([(895, 330), (927, 382), (968, 330), (1000, 382)], dark, 12)
        d.rounded_rectangle((881, 451, 1015, 561), 23, fill=mint, outline=dark, width=7)
        for y in (485, 515):
            line([(882, y), (1015, y)], dark, 6)
    line([(76, 653), (76 + 1128 * (index + t) / len(STORY), 653)], red, 6)
    return img


def preview():
    cols = min(4, math.ceil(math.sqrt(len(STORY))))
    sheet = Image.new("RGB", (cols * 400, math.ceil(len(STORY) / cols) * 225))
    for i in range(len(STORY)):
        tile = frame(i, 0.52).resize((400, 225), Image.Resampling.LANCZOS)
        sheet.paste(tile, (i % cols * 400, i // cols * 225))
    sheet.save(OUT / "preview.png")


def render():
    length = duration()
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgb24",
           "-video_size", "1280x720", "-framerate", str(FPS), "-i", "pipe:0", "-i", str(VOICE),
           "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
           "-maxrate", "1150k", "-bufsize", "2M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
           "-movflags", "+faststart", str(VIDEO)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        for i, scene in enumerate(STORY):
            end = STORY[i+1]["start"] if i + 1 < len(STORY) else length
            a, b = round(scene["start"] * FPS), round(end * FPS)
            for n in range(a, b):
                encoder.stdin.write(frame(i, (n - a) / max(1, b - a - 1)).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("Encoding failed")


def verify():
    streams = probe(VIDEO)["streams"]
    video = next(s for s in streams if s["codec_type"] == "video")
    audio = next(s for s in streams if s["codec_type"] == "audio")
    seconds = duration()
    for stream in (video, audio):
        if abs(float(stream["duration"]) - seconds) > .2:
            raise ValueError("Unexpected stream duration")
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", str(VIDEO), "-f", "null", "-"], check=True)
    print(json.dumps(dict(duration=float(video["duration"]), video=video["codec_name"], audio=audio["codec_name"],
                          width=video["width"], height=video["height"], bytes=VIDEO.stat().st_size)))


if __name__ == "__main__":
    action = sys.argv[1]
    if action == "inspect":
        inspect()
    else:
        STORY = json.loads((ROOT / "story.json").read_text(encoding="utf8"))["scenes"]
        {"preview": preview, "render": render, "verify": verify}[action]()
