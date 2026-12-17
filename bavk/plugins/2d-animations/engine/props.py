"""General-purpose everyday 2D props and document primitives for 9:16 Shorts.
For topic-specific objects, draw custom 2D vector shapes directly in <P>/scenes.py to match the narration."""
import math, os, random
import skia
from .kit import *


def textlines(c, x0, y0, x1, n, gap=30, v='#8E8878', w=6):
    r = random.Random(int(x0 * 7 + y0))
    for i in range(n):
        c.drawLine(x0, y0 + i * gap, x1 - r.uniform(0, (x1 - x0) * .3), y0 + i * gap, ink(w, v))


def bills(c, x, y, rot=0, n=3):
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    for a_ in (-16, -4, 9)[:n]:
        c.save()
        c.rotate(a_)
        rect(c, -130, -70, 130, 70, '#6FA36A', LW)
        rect(c, -108, -50, 108, 50, '#84B67E', LW * .5)
        circ(c, 0, 0, 26, '#6FA36A', LW * .5)
        label(c, "$", 0, 14, 40, '#2F5A2E', align='center', skew=0)
        c.restore()
    c.restore()


def sleeve(c, x0, y0, x1, y1, width, v, cuff='#F4EFE2', skin='#E6BE8E', fingers=True):
    ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
    L = math.hypot(x1 - x0, y1 - y0)
    hr = width * .5
    c.save()
    c.translate(x0, y0)
    c.rotate(ang)
    circ(c, L + hr * .55, 0, hr, skin, LW)
    if fingers:
        for k in (-.42, 0, .42):
            c.drawLine(L + hr * 1.2, k * hr, L + hr * 1.52, k * hr * 1.1, ink(LW * .8))
    rect(c, -200, -width / 2, L, width / 2, v, LW)
    rect(c, L - 34, -width / 2 - 5, L + 6, width / 2 + 5, cuff, LW)
    c.restore()


def arrow(c, a, b, v, size=34):
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    ca, sa = math.cos(ang), math.sin(ang)
    tip = (b[0] + ca * size * .6, b[1] + sa * size * .6)
    poly(c, [tip, (b[0] - sa * size * .7, b[1] + ca * size * .7), (b[0] + sa * size * .7, b[1] - ca * size * .7)], v, LW * .6)


def doc_newspaper(c, o, t, ring=0.0):
    soft_shadow(c, -352, -268, 372, 292)
    rect(c, -360, -280, 360, 280, '#F1EAD6', LW)
    title = o.get('title', 'THE DAILY NEWS')
    head = o.get('text', 'BREAKING NEWS')
    label(c, title, 0, -206, fit_size(title, 74, 660, MARKER), INK, font=MARKER, align='center', skew=0)
    c.drawLine(-330, -182, 330, -182, ink(5))
    c.drawLine(-330, -170, 330, -170, ink(2.5))
    hs = fit_size(head, 50, 640)
    label(c, head, 0, -108, hs, INK, align='center', skew=-0.06)
    rect(c, -320, -72, -40, 240, '#E3DAC2', LW * .6)
    poly(c, [(-300, 220), (-220, 60), (-160, 140), (-100, 20), (-55, 220)], '#B9AE90', LW * .5)
    circ(c, -95, -18, 22, '#D9C27A', LW * .5)
    textlines(c, -10, -56, 320, 10)
    if ring > 0:
        rg = skia.Path()
        rg.addArc(skia.Rect(-hs * len(head) * .27 - 36, -164, hs * len(head) * .27 + 36, -84), -170, 356 * ease(ring))
        c.drawPath(rg, ink(10, RED))


def doc_letter(c, o, t, ring=0.0):
    soft_shadow(c, -302, -348, 322, 372)
    rect(c, -310, -360, 310, 360, '#FBFAF2', LW)
    head = o.get('title', 'OFFICIAL LETTER')
    blue = o.get('ink', '#2A44A8')
    circ(c, 0, -280, 38, blue, LW * .6)
    c.drawCircle(0, -280, 20, fp('#FBFAF2'))
    label(c, head, 0, -196, fit_size(head, 44, 540), blue, align='center', skew=0)
    c.drawLine(-260, -168, 260, -168, ink(3, blue))
    if o.get('text'):
        label(c, o['text'], -250, -110, fit_size(o['text'], 38, 500), INK, skew=-0.04)
    textlines(c, -250, -60, 260, 8, 38)


def doc_contract(c, o, t, ring=0.0):
    o = dict(o)
    o.setdefault('title', 'CONTRACT')
    o['ink'] = INK
    doc_letter(c, o, t, ring)


def doc_receipt(c, o, t, ring=0.0):
    soft_shadow(c, -182, -372, 202, 392)
    rect(c, -190, -380, 190, 380, '#FFFFFF', LW)
    label(c, o.get('title', 'RECEIPT'), 0, -300, 50, INK, font=MARKER, align='center', skew=0)
    rows = o.get('rows', [["ITEM", "$9.99"], ["ITEM", "$4.50"]])
    for i, (a, b) in enumerate(rows[:6]):
        label(c, str(a), -160, -210 + i * 62, 34, '#4A4650', skew=0)
        label(c, str(b), 160, -210 + i * 62, 34, '#4A4650', align='right', skew=0)


def doc_photo(c, o, t, ring=0.0):
    soft_shadow(c, -262, -292, 282, 332)
    rect(c, -270, -300, 270, 320, '#FBFAF2', LW)
    rect(c, -230, -260, 230, 200, '#8FB5D0', LW * .6)
    poly(c, [(-230, 200), (-120, 20), (-40, 120), (60, -40), (230, 200)], '#5A7A5A', LW * .5)
    circ(c, 140, -170, 34, '#FFE27A', LW * .5)


def doc_cash(c, o, t, ring=0.0):
    bills(c, -110, -50, 8)
    bills(c, 110, 70, -10)


def doc_phone(c, o, t, ring=0.0):
    soft_shadow(c, -182, -352, 202, 372)
    rect(c, -190, -360, 190, 360, '#1E1E26', LW, r=40)
    rect(c, -166, -320, 166, 320, '#EAF2FA', LW * .5, r=18)


DOCS = dict(newspaper=doc_newspaper, letter=doc_letter, contract=doc_contract, receipt=doc_receipt, photo=doc_photo, cash=doc_cash, phone=doc_phone)


def ic_bulb(c, t, o):
    for k, a in ((240, 20), (170, 30)):
        c.drawCircle(0, -40, k, fp('#FFE9A0', a))
    circ(c, 0, -40, 115, '#FFE27A', LW)
    rect(c, -52, 66, 52, 142, '#A0A4B0', LW, r=10)
    for y in (92, 116):
        c.drawLine(-52, y, 52, y, ink(LW * .6))
    w = skia.Path()
    w.moveTo(-34, 66); w.lineTo(-18, -28); w.lineTo(0, 10); w.lineTo(18, -28); w.lineTo(34, 66)
    c.drawPath(w, ink(LW * .7, '#B8862A'))


def ic_brain(c, t, o):
    p = skia.Path()
    for (x, y, r) in ((-80, -40, 80), (0, -80, 90), (80, -40, 80), (-60, 40, 80), (60, 40, 80), (0, 10, 80)):
        p.addCircle(x, y, r)
    p = skia.Op(p, skia.Path(), skia.PathOp.kUnion_PathOp)
    shape(c, p, '#F4A0B8', LW)
    line(c, 0, -160, 0, 110, LW * .7, '#B85A78')


def ic_clock(c, t, o):
    circ(c, 0, 0, 135, '#F4EFE2', LW * 1.2)
    for i in range(12):
        a = i * math.pi / 6
        c.drawLine(112 * math.cos(a), 112 * math.sin(a), 126 * math.cos(a), 126 * math.sin(a), ink(LW * .7))
    a1 = t * 4
    a2 = t * .4
    line(c, 0, 0, 95 * math.sin(a1), -95 * math.cos(a1), LW, RED)
    line(c, 0, 0, 60 * math.sin(a2), -60 * math.cos(a2), LW * 1.3)
    c.drawCircle(0, 0, 9, fp(INK))


def ic_moneybag(c, t, o):
    p = skia.Path()
    p.moveTo(-50, -90); p.cubicTo(-200, -20, -170, 150, 0, 150); p.cubicTo(170, 150, 200, -20, 50, -90); p.close()
    shape(c, p, '#C9A25A', LW)
    poly(c, [(-50, -90), (50, -90), (80, -150), (30, -130), (0, -160), (-30, -130), (-80, -150)], '#C9A25A', LW)
    rect(c, -60, -102, 60, -82, '#8A6A3A', LW * .8, r=8)
    label(c, "$", 0, 70, 150, '#5E4A20', font=MARKER, align='center', skew=0)


def ic_coins(c, t, o):
    n = int(o.get('n', 5))
    for k in range(3):
        for i in range(n - k * 2):
            x = (k - 1) * 125
            y = 115 - i * 25
            oval(c, x - 56, y - 20, x + 56, y + 20, '#E8B84A', LW * .8)


def ic_house(c, t, o):
    rect(c, -135, -40, 135, 145, o.get('color', '#E8D6B0'), LW)
    poly(c, [(-175, -30), (0, -165), (175, -30)], '#C8242C', LW)
    rect(c, -38, 40, 38, 145, '#6A4428', LW)


def ic_trophy(c, t, o):
    p = skia.Path()
    p.moveTo(-105, -135); p.lineTo(105, -135); p.cubicTo(105, 0, 48, 38, 0, 38); p.cubicTo(-48, 38, -105, 0, -105, -135); p.close()
    shape(c, p, '#F2C14E', LW)
    rect(c, -20, 38, 20, 96, '#D9A53A', LW)
    rect(c, -76, 96, 76, 145, '#6A4428', LW, r=8)
    label(c, "1", 0, -38, 96, '#B8862A', font=MARKER, align='center', skew=0)


def ic_heart(c, t, o):
    b = 1 + .06 * math.sin(t * 7)
    c.save(); c.scale(b, b)
    p = skia.Path()
    p.moveTo(0, 125); p.cubicTo(-210, -10, -125, -180, 0, -76); p.cubicTo(125, -180, 210, -10, 0, 125); p.close()
    shape(c, p, o.get('color', '#E8485A'), LW)
    c.restore()


def ic_lock(c, t, o):
    sh = skia.Path()
    sh.addArc(skia.Rect(-76, -180, 76, -28), 180, 180)
    c.drawPath(sh, ink(LW * 3.8)); c.drawPath(sh, ink(LW * 2.2, '#A0A4B0'))
    rect(c, -125, -105, 125, 115, '#F2C14E', LW, r=20)
    circ(c, 0, -10, 22, INK, 0); rect(c, -8, -10, 8, 48, INK, 0)


def ic_hourglass(c, t, o):
    rect(c, -125, -165, 125, -135, '#8E5C36', LW)
    rect(c, -125, 135, 125, 165, '#8E5C36', LW)
    g = skia.Path()
    g.moveTo(-95, -135); g.lineTo(95, -135); g.lineTo(10, 0); g.lineTo(95, 135); g.lineTo(-95, 135); g.lineTo(-10, 0); g.close()
    shape(c, g, '#E8F4FA', LW)
    k = (t * .25) % 1.0
    poly(c, [(-90 + 80 * k, -130 + 130 * k), (90 - 80 * k, -130 + 130 * k), (8, 0), (-8, 0)], '#F59E0B', 0)
    poly(c, [(-90, 132), (90, 132), (90 - 80 * (1 - k), 132 - 110 * k), (-90 + 80 * (1 - k), 132 - 110 * k)], '#F59E0B', 0)
    c.drawLine(0, 0, 0, 132, ink(5, '#F59E0B'))


def ic_warning(c, t, o):
    poly(c, [(0, -165), (180, 145), (-180, 145)], '#F2C14E', LW * 1.3)
    label(c, "!", 0, 115, 210, INK, font=MARKER, align='center', skew=0)


def ic_laptop(c, t, o):
    rect(c, -190, -160, 190, 76, '#2A2A34', LW, r=14)
    rect(c, -168, -140, 168, 56, o.get('screen', '#7FD0FF'), LW * .6)
    poly(c, [(-230, 76), (230, 76), (255, 125), (-255, 125)], '#A0A4B0', LW)
    if o.get('text'):
        label(c, o['text'], 0, -28, fit_size(o['text'], 64, 300), INK, align='center', skew=0)


def ic_book(c, t, o):
    poly(c, [(-210, -115), (0, -85), (0, 145), (-210, 115)], '#F4EFE2', LW)
    poly(c, [(210, -115), (0, -85), (0, 145), (210, 115)], '#F4EFE2', LW)


def ic_phone(c, t, o):
    c.save(); c.scale(.5, .5); doc_phone(c, o, t); c.restore()


def ic_calendar(c, t, o):
    rect(c, -140, -140, 140, 150, '#F7F3E8', LW)
    rect(c, -140, -140, 140, -65, '#C8242C', LW)
    top, big = o.get('top', 'DAY'), o.get('text', '1')
    label(c, top, 0, -88, fit_size(top, 52, 240), CREAM, align='center', skew=0)
    label(c, big, 0, 105, fit_size(big, 140, 240), INK, align='center', skew=0, font=MARKER)


def ic_target(c, t, o):
    for r_, v in ((160, '#E8485A'), (112, '#FFFFFF'), (65, '#E8485A'), (24, '#FFFFFF')):
        circ(c, 0, 0, r_, v, LW * .8)
    line(c, 0, 0, 150, -150, LW * 1.4)


def ic_money(c, t, o):
    bills(c, 0, 0, -6)


def ic_door(c, t, o):
    rect(c, -105, -170, 105, 145, '#3E2415', LW, r=6)
    rect(c, -86, -152, 86, 145, '#101018', 0)
    dw = 172 * (1.0 - o.get('open', 0.0) * 0.7)
    rect(c, -86, -152, -86 + dw, 145, o.get('color', '#A86840'), LW)
    c.drawCircle(-86 + dw - 18, -5, 9, fp('#F2C14E'))


ICONS = dict(
    bulb=ic_bulb, brain=ic_brain, clock=ic_clock, moneybag=ic_moneybag, coins=ic_coins,
    house=ic_house, trophy=ic_trophy, heart=ic_heart, lock=ic_lock, hourglass=ic_hourglass,
    warning=ic_warning, laptop=ic_laptop, book=ic_book, phone=ic_phone,
    calendar=ic_calendar, target=ic_target, money=ic_money, door=ic_door
)


def draw_prop(c, name, x, y, s, t, rot=0, **o):
    if name not in ICONS:
        raise ValueError(f"unknown icon '{name}'. Options: {', '.join(sorted(ICONS))}")
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.scale(s, s)
    c.drawOval(skia.Rect(-160, 140, 160, 190), fp((0, 0, 0), 35))
    ICONS[name](c, t, o)
    c.restore()
