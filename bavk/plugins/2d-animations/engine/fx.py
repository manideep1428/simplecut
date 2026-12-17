"""9:16 Vertical Shorts word-synced captions, minimal date/stat headers, emblems, and visual effects."""
import math
import skia
from .kit import *


def draw_header(c, h, u, t=0.0):
    """Minimal Top Banner (y = 220) used ONLY for bare years (1995), places (BERLIN), or bare numbers (91%)."""
    if not h or u <= 0:
        return
    pu = pop(min(u / 0.28, 1.0))
    title = str(h.get("title", ""))
    sub = h.get("sub")
    color = NAMED.get(h.get("color", "gold"), h.get("color", GOLD))
    y = h.get("y", 230)
    size = fit_size(title, h.get("size", 104), 900, FONT_SANS)
    c.save()
    c.translate(W / 2, y)
    c.scale(pu, pu)
    label(c, title, 0, 0, size, color, font=FONT_SANS, align='center', stroke=18, stroke_col=INK, skew=0, shadow=True)
    if sub:
        sub_s = fit_size(str(sub), h.get("sub_size", 54), 860, FONT_SANS)
        label(c, str(sub), 0, 72, sub_s, h.get("sub_color", '#FFFFFF'), font=FONT_SANS, align='center', stroke=13, stroke_col=INK, skew=0, shadow=True)
    if h.get("clock"):
        cy = 140 if sub else 96
        r = 54
        circ(c, 0, cy, r, '#FFFFFF', 6)
        for i in range(12):
            ang = i * math.pi / 6
            c.drawLine((r - 12) * math.cos(ang), cy + (r - 12) * math.sin(ang), (r - 4) * math.cos(ang), cy + (r - 4) * math.sin(ang), ink(3))
        a_hr = math.radians(-90 + 3.75 * 30)
        a_mn = math.radians(-90 + 45 * 6 + t * 45)
        line(c, 0, cy, (r - 22) * math.cos(a_hr), cy + (r - 22) * math.sin(a_hr), 6, INK)
        line(c, 0, cy, (r - 14) * math.cos(a_mn), cy + (r - 14) * math.sin(a_mn), 5, RED)
        c.drawCircle(0, cy, 5, fp(INK))
    c.restore()


def draw_caption(c, text, u, y=1420):
    """Zone 3 Word-Synced Caption (1-3 words at a time, bold white with thick black outline at y=1420)."""
    if not text:
        return
    sc = 0.92 + 0.08 * ease_out(min(max(u / 0.12, 0.0), 1.0))
    size = fit_size(text, 64, 920, FONT_SANS)
    c.save()
    c.translate(W / 2, y)
    c.scale(sc, sc)
    label(c, text, 0, 0, size, '#FFFFFF', font=FONT_SANS, align='center', stroke=15, stroke_col=INK, skew=0, shadow=True)
    c.restore()


def draw_emblem(c, cx, cy, r, kind="india"):
    if kind == "india":
        rect(c, cx - r * 1.15, cy - r * 1.15, cx + r * 1.15, cy + r * 1.15, '#FEF3C7', LW)
        circ(c, cx, cy, r * 0.92, '#F59E0B', LW)
        circ(c, cx, cy, r * 0.62, '#FEF3C7', LW * .7)
        c.drawCircle(cx, cy, r * 0.62, ink(8, '#1E3A8A'))
        c.drawCircle(cx, cy, r * 0.12, fp('#1E3A8A'))
        for i in range(24):
            a = i * math.pi / 12
            c.drawLine(cx, cy, cx + r * 0.6 * math.cos(a), cy + r * 0.6 * math.sin(a), ink(3, '#1E3A8A'))
    elif kind == "us":
        rect(c, cx - r * 1.15, cy - r * 1.15, cx + r * 1.15, cy + r * 1.15, '#FEF3C7', LW)
        circ(c, cx, cy, r * 0.92, '#FACC15', LW * .9, v='#312E81')
        for i in range(12):
            a = i * math.pi / 6
            c.drawCircle(cx + r * 0.68 * math.cos(a), cy + r * 0.68 * math.sin(a), 5, fp('#312E81'))
        poly(c, [(cx, cy - r * .36), (cx + r * .3, cy), (cx, cy + r * .36), (cx - r * .3, cy)], '#92400E', LW * .6)
    elif kind == "cia":
        rect(c, cx - r * 1.15, cy - r * 1.15, cx + r * 1.15, cy + r * 1.15, '#334155', LW * .8)
        circ(c, cx, cy, r * 0.9, '#1E293B', LW * 1.1, v='#F8FAFC')
        label(c, "CIA", cx, cy + 26, r * 0.58, '#FACC15', font=FONT_SANS, align='center', stroke=6, skew=0)
    elif kind == "pakistan":
        rect(c, cx - r * 1.15, cy - r * 1.15, cx + r * 1.15, cy + r * 1.15, '#ECFDF5', LW)
        circ(c, cx, cy, r * 0.88, '#064E3B', LW)
        c.drawCircle(cx - r * .06, cy, r * .48, fp('#FFFFFF'))
        c.drawCircle(cx + r * .12, cy - r * .08, r * .40, fp('#064E3B'))
        c.drawCircle(cx + r * .22, cy - r * .16, r * .12, fp('#FFFFFF'))


def poplabel(c, s, x, y, u, size=80, v=LIME, rot=-3, font=None, stroke=14, max_w=860):
    if u <= 0:
        return
    size = fit_size(s, size, max_w, font)
    pu = pop(min(u / .3, 1))
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.scale(pu, pu)
    label(c, s, 0, 0, size, v, font=font, align='center', stroke=stroke if font is None else 10, skew=-0.08 if font is None else 0, shadow=True)
    c.restore()


def stamp(c, txt, x, y, u, rot=-8, size=96, v=RED, max_w=820):
    if u <= 0:
        return
    size = fit_size(txt, size, max_w, MARKER)
    sc = 2.4 - 1.4 * ease_out(min(u * 5, 1))
    a = min(u * 8, 1)
    w = text_w(txt, size, MARKER)
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.scale(sc, sc)
    for inset, wd in ((0, 12), (15, 5)):
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(-w / 2 - 42 + inset, -size * .95 + inset, w / 2 + 42 - inset, size * .34 - inset), 14, 14), ink(wd, v, 255 * a))
    label(c, txt, 0, 0, size, v, font=MARKER, align='center', skew=0, alpha=a)
    c.restore()


def alert_bang(c, x, y, u):
    if u <= 0:
        return
    sc = back(min(u / 0.25, 1.0), 1.8) * (1.0 + 0.06 * math.sin(u * 14))
    c.save()
    c.translate(x, y)
    c.scale(sc, sc)
    rect(c, -22, -110, 22, 20, RED, LW, r=6)
    rect(c, -22, 42, 22, 82, RED, LW, r=6)
    c.restore()


def tag(c, s, u, x=60, y=130):
    a = ease_out(u * 3)
    if a <= 0:
        return
    w = text_w(s, 42, FONT_SANS)
    c.save()
    c.translate(-40 * (1 - a), 0)
    c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(x, y - 48, x + w + 56, y + 18), 10, 10), fp((10, 12, 26), 215 * a))
    c.drawRect(skia.Rect(x, y - 48, x + 10, y + 18), fp(GOLD, 255 * a))
    label(c, s, x + 28, y, 42, CREAM, font=FONT_SANS, alpha=a, skew=0)
    c.restore()


def lower_third(c, name, sub, u, x=540, y=1260):
    if u <= 0:
        return
    a = back(min(u * 2.6, 1), 1.4)
    w = max(text_w(name, 58, FONT_SANS), text_w(sub or '', 36, FONT_SANS), 360)
    c.save()
    c.translate(x, y)
    c.scale(a, a)
    rect(c, -w / 2 - 44, -64, w / 2 + 44, 60, (12, 14, 28), LW * .8, r=12)
    c.drawRect(skia.Rect(-w / 2 - 40, -60, -w / 2 - 26, 56), fp(GOLD))
    label(c, name, 0, -4, 58, CREAM, font=FONT_SANS, align='center', skew=0)
    if sub:
        label(c, sub, 0, 42, 34, GOLD, font=FONT_SANS, align='center', skew=0)
    c.restore()


def typed(c, text, t, t0, dur, size=96, color='#FFFFFF', y=None, max_w=900, font=None):
    font = font or FONT_HAND
    lines = wrap(text, size, max_w, font)
    while len(lines) > 4 and size > 54:
        size *= .88
        lines = wrap(text, size, max_w, font)
    words = text.split()
    tot = max(1, sum(len(w) + 1 for w in words))
    acc = 0
    k = 0
    for w in words:
        if t >= t0 + dur * acc / tot - .04:
            k += 1
        acc += len(w) + 1
    f = skia.Font(font, size)
    lh = size * 1.15
    y0 = (H * 0.46 if y is None else y) - lh * (len(lines) - 1) / 2 + size * .32
    shown = 0
    for i, ln in enumerate(lines):
        lw_ = ln.split()
        n = max(0, min(len(lw_), k - shown))
        shown += len(lw_)
        if n:
            c.drawString(" ".join(lw_[:n]), W / 2 - f.measureText(ln) / 2, y0 + i * lh, f, fp(color))


def ring(c, x, y, rx, ry, u, v=RED, w=12):
    if u <= 0:
        return
    p = skia.Path()
    p.addArc(skia.Rect(x - rx, y - ry, x + rx, y + ry), -110, 352 * ease(min(u, 1)))
    c.drawPath(p, ink(w, v))


def bubble(c, x, y, w, h, u, text=None, icon=None, tail=(540, 800), t=0.0, thought=True):
    if u <= 0:
        return
    from .props import draw_prop
    k = back(min(u / .35, 1), 1.5)
    c.save()
    c.translate(x, y)
    c.scale(k, k)
    if thought:
        for i, r_ in enumerate((12, 20)):
            tx = lerp(tail[0] - x, -w * .15, .35 + i * .3)
            ty = lerp(tail[1] - y, h * .4, .35 + i * .3)
            circ(c, tx, ty, r_, '#FFFFFF', LW * .7)
        p = skia.Path()
        for i in range(10):
            a = i * math.pi / 5
            p.addOval(skia.Rect(math.cos(a) * w * .42 - w * .18, math.sin(a) * h * .38 - h * .2, math.cos(a) * w * .42 + w * .18, math.sin(a) * h * .38 + h * .2))
        p.addOval(skia.Rect(-w * .44, -h * .4, w * .44, h * .4))
        p = skia.Op(p, skia.Path(), skia.PathOp.kUnion_PathOp)
    else:
        p = skia.Path()
        p.addRRect(skia.RRect.MakeRectXY(skia.Rect(-w / 2, -h / 2, w / 2, h / 2), 36, 36))
        tl = skia.Path()
        tl.moveTo(-26, h / 2 - 10)
        tl.lineTo(tail[0] - x, tail[1] - y)
        tl.lineTo(26, h / 2 - 10)
        tl.close()
        p = skia.Op(p, tl, skia.PathOp.kUnion_PathOp)
    shape(c, p, '#FFFFFF', LW)
    if icon:
        draw_prop(c, icon, 0, -10, min(w, h) / 480, t)
    elif text:
        size = 50
        lines = wrap(text, size, w * .76)
        while len(lines) > 3 and size > 28:
            size *= .88
            lines = wrap(text, size, w * .76)
        for i, ln in enumerate(lines):
            label(c, ln, 0, (i - (len(lines) - 1) / 2) * size * 1.12 + size * .32, size, INK, align='center', skew=-0.04)
    c.restore()


def number_badge(c, n, x, y, u, v=GOLD):
    if u <= 0:
        return
    k = back(min(u / .35, 1), 1.6)
    c.save()
    c.translate(x, y)
    c.scale(k, k)
    c.rotate(-6)
    circ(c, 0, 0, 105, v, LW * 1.2)
    label(c, f"#{n}", 0, 36, 105, INK, font=MARKER, align='center', skew=0)
    c.restore()
