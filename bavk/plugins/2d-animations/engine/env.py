"""Generalized 2D Environment & Architecture Builders for 9:16 Shorts (1080x1920)."""
import math, random
import skia
from .kit import *

_RNG = random.Random(42)
STARS = [(_RNG.uniform(-200, W + 200), _RNG.uniform(-200, 1200), _RNG.choice((1.6, 2.2, 2.8, 3.4)), _RNG.uniform(0, 6)) for _ in range(140)]
SPECK = [(_RNG.uniform(-200, W + 200), _RNG.uniform(-200, H + 200), _RNG.uniform(1.5, 4.2), _RNG.uniform(35, 95)) for _ in range(280)]

SKY_PALETTES = {
    "day": ("#2563EB", "#93C5FD"),
    "sunny": ("#0284C7", "#BAE6FD"),
    "sunset": ("#9D4E78", "#FBBF24"),
    "dusk": ("#3A2A6A", "#F09A6A"),
    "night": ("#0A1136", "#1E293B"),
    "space": ("#030712", "#090D16"),
    "storm": ("#334155", "#64748B"),
    "amber": ("#B45309", "#FBBF24"),
    "mint": ("#0F766E", "#99F6E4"),
}


def draw_sky(c, mood="day", horizon=1100, stars_on=None, clouds_on=True, sun_moon=False, t=0.0):
    top, bot = SKY_PALETTES.get(mood, SKY_PALETTES["day"]) if isinstance(mood, str) else mood
    c.drawRect(skia.Rect(-400, -400, W + 400, horizon + 200), sp(linear(0, 0, 0, horizon, [hx(top), hx(bot)])))
    if stars_on or (stars_on is None and mood in ("night", "space")):
        for (sx, sy, r, ph) in STARS:
            if sy < horizon:
                c.drawCircle(sx, sy, r, fp('#E8ECFF', 150 + 90 * math.sin(ph + t * 1.5)))
    if sun_moon:
        if mood in ("night", "space"):
            for k, a in ((2.6, 18), (1.8, 28)):
                c.drawCircle(860, 260, 48 * k, fp('#C9D4FF', a))
            c.drawCircle(860, 260, 48, fp('#F3EDD3'))
        else:
            for k, a in ((2.8, 22), (1.8, 40)):
                c.drawCircle(860, 260, 54 * k, fp('#FFF3B0', a))
            circ(c, 860, 260, 54, '#FFE27A', LW * .7)
    if clouds_on and mood not in ("space",):
        ccol = '#2C3B80' if mood == 'night' else '#FDE68A' if mood in ('sunset', 'amber') else '#CBD5E1' if mood == 'storm' else '#FFFFFF'
        drift = (t * 12) % 1400
        for cx, cy, cs in ((220, 460, 1.15), (840, 420, 0.95), (540, 320, 0.8)):
            draw_cloud(c, (cx + drift * 0.2) % (W + 300) - 100, cy, cs, ccol, 230)


def draw_cloud(c, x, y, s=1.0, v='#FFFFFF', a=235):
    p = skia.Path()
    for dx, dy, r in ((-70, 8, 34), (-30, -14, 46), (22, -6, 40), (64, 10, 30)):
        p.addCircle(x + dx * s, y + dy * s, r * s)
    p.addRect(skia.Rect(x - 100 * s, y + 8 * s, x + 92 * s, y + 40 * s))
    c.drawPath(p, fp(v, a))


def draw_hills(c, horizon=960, color='#4D7C0F', back_color='#3F6212', snow_peaks=False):
    if snow_peaks:
        peaks = [(-120, horizon, 180, horizon - 540, 480, horizon), (260, horizon, 560, horizon - 580, 860, horizon), (640, horizon, 940, horizon - 520, 1240, horizon)]
        for x0, y0, mx, my, x1, y1 in peaks:
            poly(c, [(x0, y0), (mx, my), (x1, y1)], back_color, LW * .8)
            sx0, sy0 = lerp(mx, x0, 0.34), lerp(my, y0, 0.34)
            sx1, sy1 = lerp(mx, x1, 0.34), lerp(my, y1, 0.34)
            poly(c, [(mx, my), (sx1, sy1), (mx + 20, sy1 - 18), (mx - 25, sy1 + 10), (sx0, sy0)], '#F8FAFC', LW * .6)
    else:
        h1 = skia.Path()
        h1.moveTo(-300, horizon)
        h1.quadTo(260, horizon - 140, 680, horizon - 45)
        h1.quadTo(960, horizon - 110, W + 300, horizon)
        h1.close()
        shape(c, h1, back_color, LW * .65)
        h2 = skia.Path()
        h2.moveTo(-300, horizon + 20)
        h2.quadTo(380, horizon - 65, 820, horizon - 15)
        h2.quadTo(1040, horizon - 50, W + 300, horizon + 20)
        h2.close()
        shape(c, h2, color, LW * .65)


def draw_ground(c, horizon=960, top_col='#65A30D', bot_col='#3F6212', road=False, pebbles=False):
    c.drawRect(skia.Rect(-400, horizon, W + 400, H + 400), sp(linear(0, horizon, 0, H, [hx(top_col), hx(bot_col)])))
    c.drawLine(-400, horizon, W + 400, horizon, ink(LW * .8, shade(bot_col, .65)))
    if pebbles:
        rng = random.Random(19)
        pcol = shade(bot_col, .78)
        for _ in range(34):
            px = rng.uniform(40, W - 40)
            py = rng.uniform(horizon + 50, H - 100)
            rx = rng.uniform(14, 36)
            c.drawOval(skia.Rect(px - rx, py - rx * .4, px + rx, py + rx * .4), fp(pcol, 110))
    if road:
        poly(c, [(320, H + 100), (490, horizon), (590, horizon), (760, H + 100)], '#475569', LW * .7)
        for i in range(6):
            u0 = i / 6.0
            u1 = (i + 0.5) / 6.0
            c.drawLine(540, lerp(horizon + 20, H, u0), 540, lerp(horizon + 20, H, u1), ink(6, '#FACC15'))


def draw_city_backdrop(c, horizon=1100, mood="day", seed=11):
    rng = random.Random(seed)
    far_col = '#1E293B' if mood == 'night' else '#94A3B8'
    x = -100
    while x < W + 100:
        bw = rng.uniform(90, 170)
        bh = rng.uniform(220, 480)
        c.drawRect(skia.Rect(x, horizon - bh, x + bw, horizon), fp(far_col))
        x += bw - 10
    pal = ['#1E293B', '#334155', '#0F172A'] if mood == 'night' else ['#CBD5E1', '#D6D3D1', '#94A3B8', '#E2E8F0']
    x = -60
    idx = 0
    while x < W + 60:
        bw = rng.uniform(140, 230)
        bh = rng.uniform(320, 640)
        bcol = pal[idx % len(pal)]
        rect(c, x, horizon - bh, x + bw, horizon, bcol, LW * .75)
        cols = max(2, int((bw - 30) // 42))
        rows = max(2, int((bh - 40) // 58))
        for r in range(rows):
            for cl in range(cols):
                wx = x + 20 + cl * 42
                wy = horizon - bh + 24 + r * 58
                lit = mood == 'night' and rng.random() < 0.45
                rect(c, wx, wy, wx + 24, wy + 34, '#FDE047' if lit else shade(bcol, .75), LW * .4)
        x += bw + 8
        idx += 1


def draw_room(c, wall='#2F5449', floor_col='#6A4429', baseboard='#4E3020', floor_y=1240, stripes=True, wainscot=False):
    c.drawRect(skia.Rect(-400, -400, W + 400, floor_y), fp(wall))
    if stripes:
        scol = shade(wall, .9)
        for x in range(-200, W + 200, 64):
            c.drawLine(x, -200, x, floor_y, ink(8, scol))
    if wainscot:
        wy = floor_y - 180
        c.drawRect(skia.Rect(-400, wy, W + 400, floor_y), fp(baseboard))
        for x in range(-100, W + 100, 180):
            rect(c, x + 18, wy + 24, x + 162, floor_y - 24, shade(baseboard, .88), LW * .55)
        line(c, -400, wy, W + 400, wy, LW)
    else:
        c.drawRect(skia.Rect(-400, floor_y - 60, W + 400, floor_y), fp(baseboard))
        line(c, -400, floor_y - 60, W + 400, floor_y - 60, LW)

    c.drawRect(skia.Rect(-400, floor_y, W + 400, H + 400), fp(floor_col))
    for i in range(1, 8):
        yy = floor_y + i * i * 11
        c.drawLine(-400, yy, W + 400, yy, ink(3, shade(floor_col, .82)))
    line(c, -400, floor_y, W + 400, floor_y, LW)


def draw_window(c, x0, y0, x1, y1, mood="night", curtains='#991B1B'):
    c.save()
    c.clipRect(skia.Rect(x0, y0, x1, y1))
    draw_sky(c, mood, y1, clouds_on=(mood != "night"))
    c.restore()
    rect(c, x0, y0, x1, y1, (0, 0, 0, 0), LW)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    line(c, mx, y0, mx, y1, 10, '#3B2416')
    line(c, x0, my, x1, my, 10, '#3B2416')
    rect(c, x0 - 24, y1, x1 + 24, y1 + 24, '#5C3A24', LW * .8)
    if curtains:
        for cx0, cx1 in ((x0 - 56, x0 + 12), (x1 - 12, x1 + 56)):
            poly(c, [(cx0, y0 - 20), (cx1, y0 - 20), (cx1 + 8, y1 + 36), (cx0 - 8, y1 + 36)], curtains, LW * .85)


def draw_executive_desk(c, y=1060, wood='#3E1F0E', top='#5C3016', nameplate=None, flag=None, laptop=False, papers=True):
    rect(c, -80, y + 25, W + 80, H + 200, wood, LW)
    rect(c, -80, y, W + 80, y + 42, top, LW)
    if papers:
        poly(c, [(780, y + 28), (970, y + 28), (1000, y + 76), (810, y + 76)], '#E2E8F0', LW * .55)
    if flag:
        from .kit import _draw_mini_flag
        line(c, 90, y + 75, 90, y - 95, 6, '#CBD5E1')
        oval(c, 60, y + 65, 120, y + 85, '#94A3B8', LW * .5)
        _draw_mini_flag(c, 94, y - 90, 92, 60, flag)
    if laptop:
        rect(c, 220, y - 110, 420, y + 10, '#334155', LW * .8, r=10)
        circ(c, 320, y - 50, 14, '#94A3B8', 0)
    if nameplate:
        w = max(240, text_w(nameplate, 28, FONT_SANS) + 48)
        rect(c, W / 2 - w / 2, y + 18, W / 2 + w / 2, y + 72, '#1E293B', LW * .7, r=6)
        label(c, nameplate, W / 2, y + 54, 28, GOLD, font=FONT_SANS, align='center', skew=0)


def draw_paper_bg(c, color='#F3E6C8'):
    c.drawRect(skia.Rect(-400, -400, W + 400, H + 400), sp(radial(W / 2, H / 2, 1100, [hx(shade(color, 1.06)), hx(color), hx(shade(color, .82))], [0, .55, 1])))
    for (sx, sy, r, a) in SPECK[::2]:
        c.drawCircle(sx, sy, r, fp(shade(color, .72), a * .55))
