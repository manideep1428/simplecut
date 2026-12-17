"""ReachMora 2D Shorts kit: 1080x1920 (9:16) vertical design space, shapes, lighting, grade, and expressive 2D characters."""
import math, os, random
import numpy as np, skia

W, H, FPS = 1080, 1920, 30
RES = int(os.environ.get("RM_RES", "1080"))
OW, OH = (540, 960) if RES == 540 else (720, 1280) if RES == 720 else (1080, 1920)
OS = OW / W
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FD = os.environ.get("RM_FONTS", os.path.join(ROOT, "fonts")) + os.sep


def _font(name):
    tf = skia.Typeface.MakeFromFile(FD + name)
    if tf is None:
        raise SystemExit(f"font missing: {FD + name}")
    return tf


def _sans_font():
    for p in ("C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/segoeuib.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if os.path.exists(p):
            tf = skia.Typeface.MakeFromFile(p)
            if tf is not None:
                return tf
    return _font("Kalam-Bold.ttf")


FONT_HAND = _font("CaveatBrush-Regular.ttf")
KALAM = _font("Kalam-Bold.ttf")
MARKER = _font("PermanentMarker-Regular.ttf")
FONT_SANS = _sans_font()

INK = (24, 22, 27)
LW = 6.0
GOLD = '#FACC15'
RED = '#DC2626'
LIME = '#B8F04A'
CREAM = '#FFF6DC'
SKY = '#7FC8F8'
PINK = '#FF6FA0'
GREEN = '#22C55E'
NAMED = dict(
    lime=LIME, cream=CREAM, red=RED, gold=GOLD, yellow=GOLD,
    sky=SKY, pink=PINK, white='#FFFFFF', green=GREEN, orange='#FF9A3C'
)


def C(rgb, a=255):
    return skia.Color(int(rgb[0]), int(rgb[1]), int(rgb[2]), int(max(0, min(255, a))))


def hx(h, a=255):
    h = NAMED.get(h, h).lstrip('#')
    return C((int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)), a)


def col(v, a=255):
    return hx(v, a) if isinstance(v, str) else C(v, a)


def rgb(h):
    h = NAMED.get(h, h).lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def shade(h, k):
    r, g, b = rgb(h)
    if k <= 1:
        r, g, b = r * k, g * k, b * k
    else:
        r, g, b = r + (255 - r) * (k - 1), g + (255 - g) * (k - 1), b + (255 - b) * (k - 1)
    return '#%02X%02X%02X' % (int(min(255, r)), int(min(255, g)), int(min(255, b)))


def radial(cx, cy, r, colors, pos=None):
    return skia.GradientShader.MakeRadial(center=(cx, cy), radius=r, colors=colors, positions=pos)


def linear(x0, y0, x1, y1, colors, pos=None):
    return skia.GradientShader.MakeLinear(points=[(x0, y0), (x1, y1)], colors=colors, positions=pos)


def ease(u):
    u = min(max(u, 0), 1)
    return 0.5 - 0.5 * math.cos(math.pi * u)


def ease_out(u):
    u = min(max(u, 0), 1)
    return 1 - (1 - u) ** 3


def pop(u):
    if u <= 0:
        return 0.0
    if u >= 1:
        return 1.0
    return 1.15 * ease_out(u / 0.6) if u < 0.6 else 1.15 - 0.15 * ease((u - 0.6) / 0.4)


def back(u, k=1.9):
    u = min(max(u, 0.0), 1.0) - 1
    return 1 + (k + 1) * u ** 3 + k * u ** 2


def lerp(a, b, k):
    return a + (b - a) * k


def K(t, t0, d):
    return min(max((t - t0) / max(d, 1e-6), 0.0), 1.0)


def blink(t, period=2.7, phase=0.0):
    return ((t + phase) % period) < 0.1


def fp(v, a=255, blur=0, blend=None):
    p = skia.Paint(AntiAlias=True, Color=col(v, a))
    if blur:
        p.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, blur))
    if blend:
        p.setBlendMode(blend)
    return p


def sp(shader, blend=None, blur=0):
    p = skia.Paint(AntiAlias=True)
    p.setShader(shader)
    if blend:
        p.setBlendMode(blend)
    if blur:
        p.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, blur))
    return p


def ink(w=LW, v=INK, a=255):
    p = skia.Paint(AntiAlias=True, Color=col(v, a))
    p.setStyle(skia.Paint.kStroke_Style)
    p.setStrokeWidth(w)
    p.setStrokeCap(skia.Paint.kRound_Cap)
    p.setStrokeJoin(skia.Paint.kRound_Join)
    return p


def shape(c, path, fill, w=LW, v=INK):
    c.drawPath(path, fill if isinstance(fill, skia.Paint) else fp(fill))
    if w:
        c.drawPath(path, ink(w, v))


def rect(c, x0, y0, x1, y1, fill, w=LW, r=0, v=INK):
    p = skia.Path()
    if r:
        p.addRRect(skia.RRect.MakeRectXY(skia.Rect(x0, y0, x1, y1), r, r))
    else:
        p.addRect(skia.Rect(x0, y0, x1, y1))
    shape(c, p, fill, w, v)
    return p


def soft_shadow(c, x0, y0, x1, y1):
    for g, a in ((10, 22), (5, 26), (0, 30)):
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(x0 - g, y0 - g, x1 + g, y1 + g), 14 + g, 14 + g), fp((40, 28, 8), a))


def circ(c, x, y, r, fill, w=LW, v=INK):
    p = skia.Path()
    p.addCircle(x, y, r)
    shape(c, p, fill, w, v)
    return p


def oval(c, x0, y0, x1, y1, fill, w=LW, v=INK):
    p = skia.Path()
    p.addOval(skia.Rect(x0, y0, x1, y1))
    shape(c, p, fill, w, v)
    return p


def line(c, x0, y0, x1, y1, w=LW, v=INK, a=255):
    c.drawLine(x0, y0, x1, y1, ink(w, v, a))


def poly(c, pts, fill, w=LW, v=INK):
    p = skia.Path()
    p.moveTo(*pts[0])
    for q in pts[1:]:
        p.lineTo(*q)
    p.close()
    shape(c, p, fill, w, v)
    return p


def text_w(s, size, font=None):
    return skia.Font(font or KALAM, size).measureText(str(s))


def label(c, s, x, y, size, color, font=None, align='left', stroke=0, stroke_col=INK, skew=-0.06, alpha=1.0, rot=0.0, shadow=False):
    s = str(s)
    f = skia.Font(font or KALAM, size)
    w = f.measureText(s)
    ox = -w / 2 if align == 'center' else -w if align == 'right' else 0
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    if skew:
        c.skew(skew, 0)
    if shadow:
        c.drawString(s, ox + 4, 5, f, fp((0, 0, 0), 150 * alpha))
    if stroke:
        c.drawString(s, ox, 0, f, ink(stroke, stroke_col, 255 * alpha))
    c.drawString(s, ox, 0, f, fp(color, 255 * alpha))
    c.restore()
    return w


def fit_size(s, size, max_w, font=None):
    w = text_w(s, size, font)
    return size if w <= max_w or w <= 0 else size * max_w / w


def wrap(s, size, max_w, font=None):
    words, lines, cur = str(s).split(), [], ""
    for w_ in words:
        t = (cur + " " + w_).strip()
        if cur and text_w(t, size, font) > max_w:
            lines.append(cur)
            cur = w_
        else:
            cur = t
    if cur:
        lines.append(cur)
    return lines


def night(c, lights, ambient='#4C5CA0'):
    p = skia.Paint()
    p.setBlendMode(skia.BlendMode.kMultiply)
    c.saveLayer(None, p)
    c.drawPaint(fp(ambient))
    for L in lights:
        if L[0] == 'pool':
            _, x, y, r, a = L
            c.drawCircle(x, y, r, sp(radial(x, y, r, [C((0, 0, 0), 255 * a), C((0, 0, 0), 255 * a * .75), C((0, 0, 0), 0)], [0, .5, 1]), blend=skia.BlendMode.kDstOut))
        elif L[0] == 'oval':
            _, x, y, rx, ry, a = L
            c.save()
            c.translate(x, y)
            c.scale(1, ry / rx)
            c.drawCircle(0, 0, rx, sp(radial(0, 0, rx, [C((0, 0, 0), 255 * a), C((0, 0, 0), 255 * a * .7), C((0, 0, 0), 0)], [0, .55, 1]), blend=skia.BlendMode.kDstOut))
            c.restore()
        else:
            _, path, a, blur = L
            c.drawPath(path, fp((0, 0, 0), 255 * a, blur=blur, blend=skia.BlendMode.kDstOut))
    c.restore()


def add_light(c, x, y, r, v, a):
    c.drawCircle(x, y, r, sp(radial(x, y, r, [col(v, a), col(v, a * .4), col(v, 0)], [0, .5, 1]), blend=skia.BlendMode.kPlus))


def cone_path(x, y, top_w, bot_w, length, lean=0):
    p = skia.Path()
    p.moveTo(x - top_w / 2, y)
    p.lineTo(x + top_w / 2, y)
    p.lineTo(x + lean + bot_w / 2, y + length)
    p.lineTo(x + lean - bot_w / 2, y + length)
    p.close()
    return p


N32 = skia.kN32_ColorType
BGR = N32 == skia.kBGRA_8888_ColorType
PIX_FMT = 'bgra' if BGR else 'rgba'
LINEAR = skia.SamplingOptions(skia.FilterMode.kLinear)


def np_surface(w=None, h=None):
    w = OW if w is None else w
    h = OH if h is None else h
    a = np.zeros((h, w, 4), np.uint8)
    return a, skia.Surface(a, colorType=N32, alphaType=skia.kPremul_AlphaType)


def np_image(a):
    return skia.Image.fromarray(np.ascontiguousarray(a), colorType=N32, alphaType=skia.kPremul_AlphaType)


def multiply_into(buf, m):
    x = buf[..., :3].astype(np.uint16)
    x *= m[..., :3]
    x += 127
    x //= 255
    buf[..., :3] = x


def add_into(buf, g):
    x = buf[..., :3].astype(np.uint16)
    x += g[..., :3]
    np.minimum(x, 255, out=x)
    buf[..., :3] = x


_VIG = {}
_POST = {}
_LUT = {}


def _vig_map(strength, inner=.46):
    k = (round(strength, 3), inner, OW, OH)
    if k not in _VIG:
        yy, xx = np.mgrid[0:OH, 0:OW].astype(np.float32)
        r = np.hypot(xx - OW / 2, yy - OH / 2) / (math.hypot(OW, OH) * .52)
        _VIG[k] = (strength * np.clip((r - inner) / (1 - inner), 0, 1))[..., None].astype(np.float32)
    return _VIG[k]


def _lut(contrast, lift):
    k = (contrast, lift)
    if k not in _LUT:
        _LUT[k] = np.clip((np.arange(256) / 255 * contrast + lift) * 255 + .5, 0, 255).astype(np.uint8)
    return _LUT[k]


def _vig16(strength):
    k = ('v16', round(strength, 3), OW, OH)
    if k not in _VIG:
        _VIG[k] = np.round((1 - _vig_map(strength)) * 256).astype(np.uint16)
    return _VIG[k]


def finish(buf, bloom=0.26, vig=0.40, contrast=0.98, lift=0.01):
    from scipy.ndimage import gaussian_filter
    pk = (OW, OH)
    if pk not in _POST:
        _POST[pk] = (np_surface(OW // 4, OH // 4), np_surface(OW, OH))
    if bloom > 0:
        (sa, ss), (ua, us) = _POST[pk]
        sc_ = ss.getCanvas()
        sc_.save()
        sc_.scale(.25, .25)
        sc_.drawImage(np_image(buf), 0, 0, LINEAR)
        sc_.restore()
        s = sa[..., :3].astype(np.float32) * (1.7 / 255) - .78
        np.clip(s, 0, 1, out=s)
        s = gaussian_filter(s, (5 * OS, 5 * OS, 0))
        sa[..., :3] = (s * (255 * bloom)).astype(np.uint8)
        sa[..., 3] = 255
        uc = us.getCanvas()
        uc.save()
        uc.scale(4, 4)
        uc.drawImage(np_image(sa), 0, 0, LINEAR)
        uc.restore()
    x = _lut(contrast, lift)[buf[..., :3]].astype(np.uint16)
    if bloom > 0:
        b = ua[..., :3].astype(np.uint16)
        xb = x * b
        xb += 255
        xb >>= 8
        x += b
        x -= xb
    if vig > 0:
        x *= _vig16(vig)
        x >>= 8
    np.minimum(x, 255, out=x)
    buf[..., :3] = x


def hblur(buf, sig):
    k = max(1, int(sig * 1.2 * OS))
    x = buf[..., :3].astype(np.float32)
    w = buf.shape[1]
    pad = np.concatenate([np.repeat(x[:, :1], k + 1, 1), x, np.repeat(x[:, -1:], k, 1)], 1)
    cs = np.cumsum(pad, axis=1)
    out = (cs[:, 2 * k + 1:] - cs[:, :-2 * k - 1]) / (2 * k + 1)
    buf[..., :3] = np.clip(out[:, :w], 0, 255).astype(np.uint8)


BODY_TOP, BODY_BOT, HEAD_R = -345, -128, 100
HEAD_CY = BODY_TOP - 74
SHOULDER = (-56, BODY_TOP + 54)
ARM = {
    'down': ((-90, -235), (-96, -168), True),
    'pocket': ((-96, -232), (-70, -176), False),
    'hip': ((-128, -238), (-84, -190), True),
    'present': ((-128, -306), (-208, -338), True),
    'gesture': ((-136, -262), (-152, -352), True),
    'chin': ((-128, -262), (-62, -322), True),
    'hat': ((-140, -400), (-104, -482), True),
    'hold': ((-96, -236), (-44, -214), True),
    'push': ((-120, -270), (-190, -262), True),
    'up': ((-138, -392), (-150, -500), True),
    'shrug': ((-132, -246), (-184, -312), True),
    'cross': ((-70, -236), (40, -262), True),
    'wave': ((-150, -330), (-176, -446), True),
    'head': ((-150, -380), (-86, -470), True),
    'point': ((-150, -300), (-236, -306), True),
    'salute': ((-145, -395), (-92, -475), True),
}
POSES = dict(
    idle=('down', 'down'), present=('down', 'present'), explain=('gesture', 'down'),
    think=('down', 'chin'), pockets=('pocket', 'pocket'), celebrate=('up', 'up'),
    shrug=('shrug', 'shrug'), point=('down', 'point'), hips=('hip', 'hip'),
    hold=('hold', 'hold'), tiphat=('down', 'hat'), wave=('down', 'wave'),
    arms_crossed=('cross', 'cross'), facepalm=('down', 'head'), stressed=('head', 'head'),
    push=('down', 'push'), present_left=('present', 'down'), salute=('down', 'salute')
)
EMOTIONS = {
    'neutral': ('dot', 'smile', 0.0, 0.0, {}),
    'calm': ('dot', 'flat', 0.0, 0.0, {}),
    'happy': ('closed', 'smile', 0.3, 0.0, {}),
    'smile': ('dot', 'smile', 0.2, 0.0, {}),
    'smug': ('half', 'smirk', 0.9, 0.0, {}),
    'shocked': ('wide', 'o', 1.0, 0.0, {}),
    'nervous': ('wide', 'flat', 1.0, -0.8, {'sweat': True}),
    'sad': ('half', 'flat', 0.0, -0.9, {}),
    'angry': ('dot', 'teeth', 0.2, 1.0, {}),
    'furious': ('wide', 'teeth', 0.4, 1.1, {}),
    'thinking': ('dot', 'flat', 0.5, -0.3, {'pupil': -1}),
    'excited': ('wide', 'smile', 1.0, 0.0, {'sparkle': True}),
    'tired': ('half', 'flat', -0.2, -0.5, {}),
    'confident': ('half', 'smile', 0.5, 0.0, {}),
    'determined': ('dot', 'flat', 0.1, 0.65, {}),
    'worried': ('dot', 'flat', 0.8, -0.8, {'sweat': True}),
    'embarrassed': ('half', 'flat', 0.0, -0.9, {'sweat': True}),
    'greedy': ('half', 'smirk', 0.9, 0.3, {'sparkle': True}),
}
SKINS = dict(
    light=('#F1CFA8', '#D6AE84'), fair=('#EBC79C', '#CFA677'),
    tan=('#D89E5C', '#B88042'), olive=('#C99252', '#A8743A'),
    brown=('#B87B3E', '#96602B'), dark=('#7A4E32', '#603B24')
)


def make_look(d):
    d = dict(d or {})
    sk = d.get('skin', 'tan')
    if sk in SKINS:
        d.setdefault('skin_d', SKINS[sk][1])
        d['skin'] = SKINS[sk][0]
    else:
        d['skin'] = sk
        d.setdefault('skin_d', shade(sk, .84))
    d.setdefault('outfit', 'suit')
    default_col = '#4D5D2A' if d['outfit'] in ('camo', 'army') else '#F8FAFC' if d['outfit'] == 'labcoat' else '#3B4660'
    d.setdefault('color', d.get('suit', default_col))
    d['suit'] = d['color']
    d.setdefault('suit_d', shade(d['color'], .78))
    d.setdefault('shirt', '#F4EFE2')
    d.setdefault('tie', '#C8242C')
    d.setdefault('hair', 'short')
    default_hair_col = '#F1F5F9' if d['hair'] in ('kalam', 'statesman') else '#1C1B22'
    d.setdefault('hair_col', default_hair_col)
    d.setdefault('hat_col', '#4D5D2A' if d.get('hat') == 'helmet' else '#2E2E38')
    d.setdefault('hat_band', '#7E1C24')
    if d.get('hat') is True:
        d['hat'] = 'fedora'
    return d


def _arm(spec):
    if isinstance(spec, str):
        return ARM.get(spec, ARM['down'])
    a, b, k = spec
    k = back(k, 1.6)
    ea, ha, sa = ARM.get(a, ARM['down'])
    eb, hb, sb = ARM.get(b, ARM['down'])
    return (lerp(ea[0], eb[0], k), lerp(ea[1], eb[1], k)), (lerp(ha[0], hb[0], k), lerp(ha[1], hb[1], k)), (sb if k > .5 else sa)


def _hair_cap(c, R, face, colr, lw, fringe=-62):
    fs = face * 14
    hp = skia.Path()
    hp.moveTo(-R - 4, -14)
    hp.arcTo(skia.Rect(-R - 4, -R - 6, R + 4, R + 4), 188, 164, False)
    hp.cubicTo(R - 8, -44, 46 + fs, fringe - 8, fs, fringe)
    hp.cubicTo(-44 + fs, fringe + 4, -R + 6, -40, -R - 4, -14)
    hp.close()
    shape(c, hp, colr, lw)
    return hp


def _draw_mini_flag(c, x, y, w, h, nation):
    if nation == 'india':
        rect(c, x, y, x + w, y + h, '#FFFFFF', 2)
        c.drawRect(skia.Rect(x + 1, y + 1, x + w - 1, y + h / 3), fp('#FF9933'))
        c.drawRect(skia.Rect(x + 1, y + 2 * h / 3, x + w - 1, y + h - 1), fp('#138808'))
        c.drawCircle(x + w / 2, y + h / 2, h * .14, fp('#000080'))
    elif nation == 'us':
        rect(c, x, y, x + w, y + h, '#FFFFFF', 2)
        for i in range(0, 5, 2):
            c.drawRect(skia.Rect(x + 1, y + i * h / 5, x + w - 1, y + (i + 1) * h / 5), fp('#B22234'))
        c.drawRect(skia.Rect(x + 1, y + 1, x + w * .45, y + h * .55), fp('#3C3B6E'))
    elif nation == 'pakistan':
        rect(c, x, y, x + w, y + h, '#01411C', 2)
        c.drawRect(skia.Rect(x + 1, y + 1, x + w * .26, y + h - 1), fp('#FFFFFF'))
        c.drawCircle(x + w * .62, y + h * .5, h * .22, fp('#FFFFFF'))
        c.drawCircle(x + w * .66, y + h * .46, h * .18, fp('#01411C'))


def draw_char(c, x, y, s, spec, face=0.0, eyes='dot', mouth='smile', brow=0.0, brow_tilt=0.0, arms=('down', 'down'),
              tilt=0.0, bob=0.0, squash=0.0, sweat=-1.0, light=-1, rim=None, hat=None, legs=None, pupil=0.0, sparkle=0.0):
    lw = max(5.2, 4.2 / max(s, 0.35))
    R = HEAD_R
    outfit = spec.get('outfit', 'suit')
    hat = spec.get('hat') if hat is None else hat
    hair = spec.get('hair', 'short')
    c.save()
    c.translate(x, y)
    c.scale(s, s)

    leg_coords = legs or ((-26, 0, 0), (26, 0, 0))
    for (hx0, fx, lift) in leg_coords:
        c.drawLine(hx0, BODY_BOT - 8, hx0 + fx, -lift, ink(lw * 1.15, '#3E1F0E'))
        c.drawLine(hx0 + fx - 14, -lift, hx0 + fx + 14, -lift, ink(lw * 1.15, '#3E1F0E'))

    c.translate(0, -bob)
    c.scale(1 + squash * .6, 1 - squash)

    if hair == 'kalam':
        c.save()
        c.translate(0, HEAD_CY)
        c.rotate(tilt)
        back_h = skia.Path()
        back_h.moveTo(-R - 22, -25)
        back_h.cubicTo(-R - 42, 20, -R - 30, 88, -R + 5, 95)
        back_h.lineTo(R - 5, 95)
        back_h.cubicTo(R + 30, 88, R + 42, 20, R + 22, -25)
        back_h.close()
        shape(c, back_h, spec.get('hair_col', '#F1F5F9'), lw)
        c.restore()

    if outfit == 'dress':
        sk = skia.Path()
        sk.moveTo(-70, BODY_BOT - 70)
        sk.lineTo(70, BODY_BOT - 70)
        sk.lineTo(104, BODY_BOT + 30)
        sk.quadTo(0, BODY_BOT + 46, -104, BODY_BOT + 30)
        sk.close()
        shape(c, sk, spec['suit'], lw)

    body = skia.Path()
    body.addRRect(skia.RRect.MakeRectXY(skia.Rect(-82, BODY_TOP, 82, BODY_BOT), 64, 70))
    c.drawPath(body, fp(spec['suit']))
    c.save()
    c.clipPath(body, doAntiAlias=True)
    sh = skia.Path(body)
    sh.offset(light * 16, -5)
    c.drawPath(skia.Op(body, sh, skia.PathOp.kDifference_PathOp), fp(spec['suit_d']))

    if outfit in ('camo', 'army'):
        c.drawRect(skia.Rect(-84, BODY_TOP, 84, BODY_BOT), fp('#586B32'))
        blobs = [
            (-50, BODY_TOP + 45, 36, 22, '#34421B'),
            (35, BODY_TOP + 55, 42, 24, '#7E6538'),
            (-20, BODY_TOP + 115, 46, 26, '#2A3614'),
            (45, BODY_TOP + 145, 38, 22, '#34421B'),
            (-55, BODY_TOP + 170, 35, 24, '#7E6538'),
            (10, BODY_TOP + 190, 40, 20, '#34421B'),
        ]
        for bx, by, rx, ry, bcol in blobs:
            c.drawOval(skia.Rect(bx - rx, by - ry, bx + rx, by + ry), fp(bcol))
        v = skia.Path()
        v.moveTo(-28, BODY_TOP - 2)
        v.lineTo(0, BODY_TOP + 46)
        v.lineTo(28, BODY_TOP - 2)
        v.close()
        shape(c, v, '#242C14', lw * .65)
        poly(c, [(-28, BODY_TOP), (-56, BODY_TOP + 28), (-14, BODY_TOP + 44), (0, BODY_TOP + 34)], '#4A5B28', lw * .65)
        poly(c, [(28, BODY_TOP), (56, BODY_TOP + 28), (14, BODY_TOP + 44), (0, BODY_TOP + 34)], '#4A5B28', lw * .65)
        c.drawCircle(-34, BODY_TOP + 24, 4.5, fp('#FACC15'))
        c.drawCircle(34, BODY_TOP + 24, 4.5, fp('#FACC15'))
        if spec.get('flag_patch'):
            _draw_mini_flag(c, -58, BODY_TOP + 62, 34, 22, spec['flag_patch'])
        if spec.get('nametag'):
            rect(c, 12, BODY_TOP + 64, 68, BODY_TOP + 84, '#242C14', lw * .45, r=3)
            label(c, spec['nametag'], 40, BODY_TOP + 79, 14, '#FACC15', font=FONT_SANS, align='center', skew=0)
    elif outfit == 'labcoat':
        c.drawRect(skia.Rect(-84, BODY_TOP, 84, BODY_BOT), fp('#F1F5F9'))
        v = skia.Path()
        v.moveTo(-36, BODY_TOP - 4)
        v.lineTo(0, BODY_TOP + 105)
        v.lineTo(36, BODY_TOP - 4)
        v.close()
        c.drawPath(v, fp('#38BDF8'))
        poly(c, [(-8, BODY_TOP + 22), (8, BODY_TOP + 22), (11, BODY_TOP + 88), (0, BODY_TOP + 102), (-11, BODY_TOP + 88)], '#1E3A8A', lw * .65)
        c.drawLine(0, BODY_TOP + 102, 0, BODY_BOT, ink(lw * .65))
        for sx in (-1, 1):
            lp = skia.Path()
            lp.moveTo(sx * 36, BODY_TOP - 2)
            lp.lineTo(sx * 48, BODY_TOP + 48)
            lp.lineTo(sx * 2, BODY_TOP + 102)
            c.drawPath(lp, ink(lw * .65))
        rect(c, 22, BODY_TOP + 75, 58, BODY_TOP + 115, '#E2E8F0', lw * .5, r=4)
        line(c, 32, BODY_TOP + 62, 32, BODY_TOP + 75, 4, '#DC2626')
        line(c, 44, BODY_TOP + 64, 44, BODY_TOP + 75, 4, '#2563EB')
    elif outfit in ('statesman_vest', 'nehru_vest'):
        c.drawRect(skia.Rect(-84, BODY_TOP, 84, BODY_BOT), fp(spec.get('color', '#334155')))
        v = skia.Path()
        v.moveTo(-26, BODY_TOP - 2)
        v.lineTo(0, BODY_TOP + 38)
        v.lineTo(26, BODY_TOP - 2)
        v.close()
        shape(c, v, '#F8FAFC', lw * .6)
        c.drawLine(0, BODY_TOP + 38, 0, BODY_BOT, ink(lw * .6))
        for by in range(BODY_TOP + 58, BODY_BOT - 18, 34):
            c.drawCircle(-10, by, 5, fp('#94A3B8'))
        rect(c, 20, BODY_TOP + 66, 56, BODY_TOP + 78, '#1E293B', lw * .45, r=2)
        line(c, 28, BODY_TOP + 52, 28, BODY_TOP + 66, 4, '#FACC15')
    elif outfit == 'suit':
        v = skia.Path()
        v.moveTo(-34, BODY_TOP - 4)
        v.lineTo(0, BODY_TOP + 96)
        v.lineTo(34, BODY_TOP - 4)
        v.close()
        c.drawPath(v, fp(spec['shirt']))
        if spec.get('bowtie'):
            by = BODY_TOP + 40
            bt = skia.Path()
            bt.moveTo(0, by)
            bt.lineTo(-24, by - 14)
            bt.lineTo(-24, by + 14)
            bt.close()
            bt.moveTo(0, by)
            bt.lineTo(24, by - 14)
            bt.lineTo(24, by + 14)
            bt.close()
            shape(c, bt, spec['tie'], lw * .75)
            circ(c, 0, by, 5, spec['tie'], lw * .7)
        elif spec.get('tie') not in (None, 'none'):
            poly(c, [(-9, BODY_TOP + 24), (9, BODY_TOP + 24), (13, BODY_TOP + 82), (0, BODY_TOP + 98), (-13, BODY_TOP + 82)], spec['tie'], lw * .75)
            for ty in range(BODY_TOP + 36, BODY_TOP + 82, 14):
                c.drawLine(-8, ty, 8, ty + 5, ink(3, '#FFFFFF', 160))
        for sx in (-1, 1):
            lp = skia.Path()
            lp.moveTo(sx * 36, BODY_TOP - 2)
            lp.lineTo(sx * 2, BODY_TOP + 98)
            lp.lineTo(sx * 2, BODY_BOT)
            c.drawPath(lp, ink(lw * .75))
        if spec.get('flag_patch'):
            _draw_mini_flag(c, -52, BODY_TOP + 54, 24, 16, spec['flag_patch'])
    elif outfit == 'hoodie':
        hood = skia.Path()
        hood.moveTo(-60, BODY_TOP - 2)
        hood.quadTo(0, BODY_TOP + 44, 60, BODY_TOP - 2)
        c.drawPath(hood, ink(lw * .8))
        for sx in (-1, 1):
            c.drawLine(sx * 16, BODY_TOP + 20, sx * 18, BODY_TOP + 84, ink(lw * .55, spec['shirt']))
    else:
        nk = skia.Path()
        nk.addArc(skia.Rect(-34, BODY_TOP - 30, 34, BODY_TOP + 26), 20, 140)
        c.drawPath(nk, ink(lw * .7))
        for by in range(BODY_TOP + 55, BODY_BOT - 20, 36):
            c.drawCircle(0, by, 4, fp(INK, 140))

    c.restore()
    c.drawPath(body, ink(lw))

    for side, a in ((-1, arms[0]), (1, arms[1])):
        e, h, show = _arm(a)
        m = 1 if side < 0 else -1
        sx, sy = SHOULDER[0] * m, SHOULDER[1]
        ex, ey, hx_, hy_ = e[0] * m, e[1], h[0] * m, h[1]
        ap = skia.Path()
        ap.moveTo(sx, sy)
        ap.quadTo(1.35 * ex - .175 * (sx + hx_), 1.35 * ey - .175 * (sy + hy_), hx_, hy_)
        c.drawPath(ap, ink(lw, '#3E1F0E'))
        if show:
            circ(c, hx_, hy_, 12, spec['skin'], lw * .8)

    c.save()
    c.translate(0, HEAD_CY)
    c.rotate(tilt)
    head = skia.Path()
    head.addCircle(0, 0, R)
    if hair == 'bald':
        for sx in (-1, 1):
            tf = skia.Path()
            tf.moveTo(sx * 84, -44)
            for (px, py) in ((112, -34), (98, -18), (118, -4), (100, 10), (112, 26), (86, 34)):
                tf.lineTo(sx * px, py)
            tf.close()
            shape(c, tf, spec.get('hair_col', '#8A8A92'), lw * .8)
    if hair == 'curly':
        for i in range(11):
            a = math.radians(165 + i * 21)
            circ(c, (R + 4) * math.cos(a), (R + 4) * math.sin(a) + 6, 34, spec['hair_col'], lw * .8)
    if hair == 'bun':
        circ(c, 0, -R - 26, 44, spec['hair_col'], lw)

    c.drawPath(head, fp(spec['skin']))
    c.save()
    c.clipPath(head, doAntiAlias=True)
    lit = skia.Path(head)
    lit.offset(light * 7, -17)
    c.drawPath(skia.Op(head, lit, skia.PathOp.kDifference_PathOp), fp(spec['skin_d']))
    if rim:
        rm = skia.Path(head)
        rm.offset(-light * 11, 4)
        c.drawPath(skia.Op(head, rm, skia.PathOp.kDifference_PathOp), fp(rim, 215))
    c.restore()
    c.drawPath(head, ink(lw))

    if hair == 'kalam':
        hcol = spec.get('hair_col', '#F1F5F9')
        for sx in (-1, 1):
            w_ = skia.Path()
            w_.moveTo(0, -R + 18)
            w_.cubicTo(sx * 45, -R - 24, sx * (R + 18), -R + 5, sx * (R + 28), -12)
            w_.cubicTo(sx * (R + 34), 32, sx * (R + 18), 78, sx * (R - 6), 88)
            w_.cubicTo(sx * (R - 18), 46, sx * (R - 14), -8, sx * 56, -42)
            w_.cubicTo(sx * 30, -56, sx * 10, -40, 0, -R + 18)
            w_.close()
            shape(c, w_, hcol, lw * .9)
        top_w = skia.Path()
        top_w.moveTo(-R + 10, -48)
        top_w.quadTo(-48, -R - 22, 0, -R + 8)
        top_w.quadTo(48, -R - 22, R - 10, -48)
        top_w.quadTo(0, -68, -R + 10, -48)
        top_w.close()
        shape(c, top_w, hcol, lw * .85)
    elif hair == 'statesman':
        hcol = spec.get('hair_col', '#E2E8F0')
        hp = skia.Path()
        hp.moveTo(-R - 6, -18)
        hp.arcTo(skia.Rect(-R - 8, -R - 12, R + 8, R), 185, 170, False)
        hp.cubicTo(R - 10, -46, 40, -68, 0, -56)
        hp.cubicTo(-40, -68, -R + 10, -46, -R - 6, -18)
        hp.close()
        shape(c, hp, hcol, lw * .9)
        c.drawLine(-28, -42, 28, -42, ink(lw * .45, shade(spec['skin'], .76)))
    elif hair == 'slick':
        hp = skia.Path()
        hp.moveTo(-R - 4, -4)
        hp.arcTo(skia.Rect(-R - 4, -R - 5, R + 4, R + 3), 181, 178, False)
        fs = face * 14
        hp.cubicTo(R - 6, -40, 56 + fs, -70, 4 + fs, -62)
        hp.cubicTo(-36 + fs, -58, -78, -44, -R - 4, -4)
        hp.close()
        shape(c, hp, spec['hair_col'], lw)
    elif hair in ('short', 'bun', 'long', 'curly'):
        _hair_cap(c, R, face, spec['hair_col'], lw, -58 if hair != 'curly' else -66)

    if hat == 'helmet':
        hm = skia.Path()
        hm.moveTo(-R - 14, -24)
        hm.arcTo(skia.Rect(-R - 14, -R - 18, R + 14, R - 10), 180, 180, False)
        hm.close()
        shape(c, hm, '#4D5D2A', lw)
        rect(c, -R - 18, -32, R + 18, -16, '#3B4820', lw * .8, r=6)
    elif hat == 'pak_cap':
        cp = skia.Path()
        cp.moveTo(-R - 8, -36)
        cp.arcTo(skia.Rect(-R - 8, -R - 6, R + 8, R - 20), 180, 180, False)
        cp.close()
        shape(c, cp, '#7C5C3E', lw * .85)
        rect(c, -R - 12, -48, R + 12, -30, '#5C4228', lw * .75, r=4)
        for gx in range(-80, 90, 28):
            c.drawLine(gx, -48, gx, -30, ink(lw * .45))
    elif hat == 'fez':
        poly(c, [(-R + 18, -42), (-R + 28, -R - 16), (R - 28, -R - 16), (R - 18, -42)], '#1E1E24', lw * .85)
    elif hat == 'fedora':
        crown = skia.Path()
        crown.moveTo(-R + 6, -56)
        crown.cubicTo(-R - 2, -R - 82, R + 2, -R - 82, R - 6, -56)
        crown.close()
        shape(c, crown, spec['hat_col'], lw)
        oval(c, -R - 40, -70, R + 40, -40, spec['hat_col'], lw)
    elif hat == 'cap':
        cp = skia.Path()
        cp.moveTo(-R - 2, -40)
        cp.arcTo(skia.Rect(-R - 2, -R - 10, R + 2, R), 182, 176, False)
        cp.close()
        shape(c, cp, spec['hat_col'], lw)
        d = 1 if face >= 0 else -1
        br = skia.Path()
        br.moveTo(d * 10, -44)
        br.quadTo(d * (R + 70), -52, d * (R + 76), -30)
        br.lineTo(d * 10, -34)
        br.close()
        shape(c, br, spec['hat_col'], lw)

    fx = face * 36
    eyy = -4
    for ex0 in (-28, 28):
        ex = ex0 + fx
        far = (face > 0 and ex0 > 0) or (face < 0 and ex0 < 0)
        sq = 1 - .25 * abs(face) if far else 1.0
        if eyes == 'wide':
            oval(c, ex - 17 * sq, eyy - 17, ex + 17 * sq, eyy + 17, '#FBFBF7', lw * .7)
            c.drawOval(skia.Rect(ex - 5.5 * sq + pupil * 6, eyy - 5.5, ex + 5.5 * sq + pupil * 6, eyy + 5.5), fp(INK))
        elif eyes == 'closed':
            e = skia.Path()
            e.moveTo(ex - 12 * sq, eyy)
            e.quadTo(ex, eyy + 9, ex + 12 * sq, eyy)
            c.drawPath(e, ink(lw * .85))
        elif eyes == 'half':
            c.save()
            c.clipRect(skia.Rect(ex - 20, eyy - 3, ex + 20, eyy + 20))
            c.drawOval(skia.Rect(ex - 6.5 * sq, eyy - 9, ex + 6.5 * sq, eyy + 9), fp(INK))
            c.restore()
            c.drawLine(ex - 13 * sq, eyy - 4, ex + 13 * sq, eyy - 4, ink(lw * .8))
        else:
            py = -4 if pupil < 0 and eyes == 'dot' and abs(pupil) > .5 else 0
            c.drawOval(skia.Rect(ex - 6 * sq, eyy - 8 + py, ex + 6 * sq, eyy + 8 + py), fp(INK))
            c.drawCircle(ex + 1.5, eyy - 3 + py, 2.0, fp((255, 255, 255), 220))
        inner = 1 if ex0 < 0 else -1
        by = eyy - 26 - brow * 9
        c.drawLine(
            ex - 15 * sq,
            by + (brow_tilt * 8 if inner < 0 else -brow_tilt * 8),
            ex + 15 * sq,
            by + (brow_tilt * 8 if inner > 0 else -brow_tilt * 8),
            ink(lw * .85)
        )

    if spec.get('glasses'):
        for ex0 in (-28, 28):
            ex = ex0 + fx
            far = (face > 0 and ex0 > 0) or (face < 0 and ex0 < 0)
            sq = 1 - .25 * abs(face) if far else 1.0
            g = skia.Path()
            g.addOval(skia.Rect(ex - 22 * sq, eyy - 20, ex + 22 * sq, eyy + 20))
            c.drawPath(g, fp((225, 240, 255), 65))
            c.drawPath(g, ink(lw * .7))
        c.drawLine(fx - 6, eyy - 3, fx + 6, eyy - 3, ink(lw * .7))

    mx, my = face * 30, 40
    if spec.get('beard'):
        bd = skia.Path()
        bd.moveTo(-R + 6, 6)
        bd.quadTo(-R + 4, R - 4, mx, R + 18)
        bd.quadTo(R - 4, R - 4, R - 6, 6)
        bd.quadTo(R * .5, 40, mx + 26, 30)
        bd.quadTo(mx, 22, mx - 26, 30)
        bd.quadTo(-R * .5, 40, -R + 6, 6)
        bd.close()
        shape(c, bd, spec['hair_col'], lw * .8)
    if spec.get('moustache'):
        mu = skia.Path()
        mu.moveTo(mx, my - 20)
        mu.cubicTo(mx - 12, my - 28, mx - 30, my - 22, mx - 40, my - 30)
        mu.cubicTo(mx - 30, my - 10, mx - 12, my - 12, mx, my - 15)
        mu.cubicTo(mx + 12, my - 12, mx + 30, my - 10, mx + 40, my - 30)
        mu.cubicTo(mx + 30, my - 22, mx + 12, my - 28, mx, my - 20)
        mu.close()
        c.drawPath(mu, fp(spec['hair_col']))

    if mouth == 'smile':
        m = skia.Path()
        m.moveTo(mx - 17, my - 2)
        m.quadTo(mx, my + 13, mx + 17, my - 2)
        c.drawPath(m, ink(lw * .8))
    elif mouth == 'smirk':
        d = 1 if face >= 0 else -1
        m = skia.Path()
        m.moveTo(mx - 15 * d, my + 3)
        m.quadTo(mx + 4 * d, my + 12, mx + 20 * d, my - 6)
        c.drawPath(m, ink(lw * .8))
    elif mouth == 'flat':
        c.drawLine(mx - 13, my + 2, mx + 13, my + 2, ink(lw * .8))
    elif mouth == 'o':
        oval(c, mx - 11, my - 11, mx + 11, my + 14, '#5A1A1E', lw * .7)
    elif mouth == 'mid':
        oval(c, mx - 13, my - 4, mx + 13, my + 10, '#5A1A1E', lw * .7)
    elif mouth == 'teeth':
        rect(c, mx - 20, my - 6, mx + 20, my + 12, '#FFFFFF', lw * .7, r=6)
        c.drawLine(mx - 18, my + 3, mx + 18, my + 3, ink(lw * .45))
        for tx in (-10, 0, 10):
            c.drawLine(mx + tx, my - 5, mx + tx, my + 11, ink(lw * .4))
    elif mouth == 'open':
        mp = skia.Path()
        mp.moveTo(mx - 20, my - 5)
        mp.lineTo(mx + 20, my - 5)
        mp.cubicTo(mx + 19, my + 24, mx - 19, my + 24, mx - 20, my - 5)
        mp.close()
        c.drawPath(mp, fp('#5A1A1E'))
        c.save()
        c.clipPath(mp, doAntiAlias=True)
        c.drawRect(skia.Rect(mx - 22, my - 6, mx + 22, my + 2), fp('#FAFAF4'))
        c.drawOval(skia.Rect(mx - 11, my + 9, mx + 11, my + 26), fp('#D05860'))
        c.restore()
        c.drawPath(mp, ink(lw * .7))

    if sparkle > 0:
        k = pop(sparkle) * (1 if sparkle < 1 else max(0, 2 - sparkle))
        sx_, sy_ = mx + 26 * (1 if face >= 0 else -1), my - 8
        st = skia.Path()
        for i in range(8):
            r_ = (20 if i % 2 == 0 else 5) * k
            a = i * math.pi / 4
            (st.moveTo if i == 0 else st.lineTo)(sx_ + r_ * math.cos(a), sy_ + r_ * math.sin(a))
        st.close()
        c.drawPath(st, fp('#FFFFFF'))
    if sweat >= 0:
        sx0, sy0 = (-1 if face > 0 else 1) * 62, -66 + 30 * (sweat % 1.0)
        d = skia.Path()
        d.moveTo(sx0, sy0 - 19)
        d.cubicTo(sx0 + 12, sy0 - 3, sx0 + 11, sy0 + 10, sx0, sy0 + 10)
        d.cubicTo(sx0 - 11, sy0 + 10, sx0 - 12, sy0 - 3, sx0, sy0 - 19)
        d.close()
        shape(c, d, '#8FC8EE', lw * .7)
    c.restore()
    c.restore()


def walk_legs(phase, stride=42, lift=18):
    a = math.sin(phase)
    return ((-10, a * stride, max(0, math.cos(phase)) * lift), (10, -a * stride, max(0, -math.cos(phase)) * lift))
