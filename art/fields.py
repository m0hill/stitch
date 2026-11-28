"""Fields are stitched: a patchwork landscape in Stitch's riso inks, drawn entirely in code.

Everything is flat ink. Tone comes from patterns (dither, dots, stripes, furrows), never blending.
Painted back to front: sky, sun, rays, clouds, hills, fields, river, trees, village, stitches.
"""
import math
import random
import sys

import numpy as np
from PIL import Image, ImageDraw

W, H = 1280, 800
HORIZON = 440
VP = 660  # where the furrows meet

PALETTE = [
    (250, 249, 244),  # 0 paper
    (24, 24, 24),     # 1 black
    (50, 86, 212),    # 2 riso blue
    (252, 217, 54),   # 3 yellow
    (255, 140, 63),   # 4 orange
    (255, 112, 179),  # 5 pink
    (104, 219, 112),  # 6 green
    (22, 140, 84),    # 7 deep green
]
WH, K, B, Y, O, P, G, DG = range(8)

rng = random.Random(int(sys.argv[1]) if len(sys.argv) > 1 else 7)
nrng = np.random.default_rng(rng.randrange(1 << 30))

C = np.full((H, W), WH, np.uint8)
YF, XF = np.mgrid[0:H, 0:W]
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16
DITHER = BAYER[YF % 4, XF % 4]


def mask(draw_fn):
    img = Image.new("L", (W, H), 0)
    draw_fn(ImageDraw.Draw(img))
    return np.array(img) > 0


def poly(points):
    return mask(lambda d: d.polygon([(round(x), round(y)) for x, y in points], fill=1))


def paint(where, ink):
    C[where] = ink


def noise(scale, octaves=4, persistence=0.5):
    """Value noise in [0, 1], `scale` pixels for the coarsest octave."""
    total = np.zeros((H, W))
    amp, norm = 1.0, 0.0
    for o in range(octaves):
        s = scale / (2**o)
        gw, gh = int(W / s) + 3, int(H / s) + 3
        grid = nrng.random((gh, gw)).astype(np.float32)
        up = np.array(Image.fromarray(grid, mode="F").resize((int(gw * s), int(gh * s)), Image.BICUBIC))
        total += amp * up[:H, :W]
        norm += amp
        amp *= persistence
    total /= norm
    return (total - total.min()) / (total.max() - total.min())


# ---- sky: blue at the top, dithered through paper to yellow at the horizon, orange by the sun
SUN = (300, HORIZON)
t = YF / HORIZON
sun_d = np.hypot(XF - SUN[0], (YF - SUN[1]) * 1.6)
d_blue = np.clip(1 - t / 0.62, 0, 1) ** 0.8
d_yellow = np.clip((t - 0.42) / 0.45, 0, 1)
d_orange = np.clip(1 - sun_d / 260, 0, 1) ** 1.6 * np.clip((t - 0.55) / 0.45, 0, 1)
sky = np.where(DITHER < d_blue, B, np.where(DITHER < d_orange, O, np.where(DITHER < d_blue + d_yellow, Y, WH)))
C[:HORIZON] = sky[:HORIZON]

# rays: dotted yellow wedges fanning up from the sun
ang = np.degrees(np.arctan2(YF - SUN[1], XF - SUN[0]))
beam_sky = np.where(DITHER < d_blue * 0.35, B, np.where(DITHER < d_blue * 0.35 + d_yellow + 0.45, Y, WH))
for a0 in np.linspace(-166, -14, 12):
    wedge = (np.abs(ang - a0) < 1.6 + 0.012 * np.abs(a0 + 90)) & (YF < HORIZON - 6) & (sun_d > 80)
    C[wedge] = beam_sky[wedge]

# the sun: a pink half disc on the horizon with a black rim, rings of orange inside
sd = np.hypot(XF - SUN[0], YF - SUN[1])
disc = (sd < 70) & (YF < HORIZON)
paint(disc, P)
paint(disc & (sd < 56) & ((XF + YF) % 2 == 0), O)
paint(disc & (sd < 42), O)
paint(disc & (sd < 30) & ((XF + YF) % 2 == 0), Y)
paint(disc & (sd < 18), Y)
paint((np.abs(sd - 70) < 1.0) & (YF < HORIZON), K)

# ---- clouds: noise inside soft envelopes, contoured in blue, sunlit undersides in yellow
N = noise(140, 5)
N2 = noise(40, 3)
def cumulus(cx, cy, width, height):
    """A heap of puffs on a flat base: big in the middle, smaller toward the ends."""
    field = np.zeros((H, W), np.float32)
    x0, x1 = max(0, int(cx - width * 0.7)), min(W, int(cx + width * 0.7))
    y0, y1 = max(0, int(cy - height * 1.6)), min(H, int(cy + height * 0.3))
    if x0 >= x1 or y0 >= y1:
        return field
    yy, xx = YF[y0:y1, x0:x1], XF[y0:y1, x0:x1]
    for _ in range(int(width / 12)):
        f = rng.uniform(-0.5, 0.5)
        px = cx + f * width
        r = height * (1 - abs(f) * 1.5) * rng.uniform(0.35, 0.8) + 4
        py = cy - r * rng.uniform(0.2, 0.9)
        dd = 1 - np.hypot(xx - px, (yy - py) * 1.15) / r
        field[y0:y1, x0:x1] = np.maximum(field[y0:y1, x0:x1], dd)
    field[y0:y1, x0:x1] *= yy < cy  # flat base
    return field


clouds = [  # cx, base y, width, height
    (170, 120, 330, 75), (820, 95, 380, 70), (1180, 160, 260, 60), (520, 215, 240, 42),
    (1000, 265, 300, 38), (90, 280, 200, 32), (430, 330, 180, 22), (800, 360, 300, 20),
    (1180, 380, 200, 16), (620, 395, 150, 12),
]
CF = np.zeros((H, W), np.float32)
for c in clouds:
    CF = np.maximum(CF, cumulus(*c))
inside = CF > 0
CF = CF + 0.22 * (N - 0.5) + 0.12 * (N2 - 0.5)
cloud = inside & (CF > 0.08) & (YF < HORIZON - 4)
paint(cloud, WH)
lvl = np.floor((CF * 0.8 + 0.55 * N2 + 0.25 * N) * 5)
contour = cloud & ((lvl != np.roll(lvl, 1, 0)) | (lvl != np.roll(lvl, 1, 1)))
shade = cloud & (CF < 0.32) & ((XF - YF) % 3 == 0)
paint(shade, B)
paint(contour, B)
base = cloud & ~np.roll(cloud, -4, 0)
paint(base & ((XF + YF) % 2 == 0), Y)
paint(cloud & ~np.roll(cloud, -1, 0), O)
edge = cloud & ~(np.roll(cloud, 1, 0) & np.roll(cloud, -1, 0) & np.roll(cloud, 1, 1) & np.roll(cloud, -1, 1))
paint(edge & (YF < np.roll(YF, 0)) | edge, B)

# birds
for _ in range(9):
    bx, by, s = rng.uniform(420, 1100), rng.uniform(120, 300), rng.uniform(3, 6)
    m = mask(lambda d: d.line([(bx - s, by - s * 0.6), (bx, by), (bx + s, by - s * 0.7)], fill=1, width=1))
    paint(m, K)


# ---- hills: a fractal ridge in grey dots, a nearer one in blue haze
def ridge(base, amp, rough, seed):
    r = random.Random(seed)
    pts = [base + r.uniform(-amp, amp), base + r.uniform(-amp, amp)]
    span = amp
    while len(pts) < W + 1:
        new = []
        for a, b in zip(pts, pts[1:]):
            new += [a, (a + b) / 2 + r.uniform(-span, span)]
        new.append(pts[-1])
        pts, span = new, span * rough
    xs = np.linspace(0, len(pts) - 1, W)
    return np.interp(xs, np.arange(len(pts)), pts)


far = ridge(HORIZON - 40, 30, 0.56, rng.random())
near = ridge(HORIZON - 14, 12, 0.52, rng.random())
far_m = (YF >= far[XF]) & (YF < HORIZON)
paint(far_m, WH)
paint(far_m & ((XF + YF) % 2 == 0), B)
paint(far_m & (np.abs(YF - far[XF]) < 1), B)
near_m = (YF >= near[XF]) & (YF < HORIZON)
paint(near_m, DG)
paint(near_m & ((XF + 2 * YF) % 4 == 0), G)
paint(near_m & (np.abs(YF - near[XF]) < 1), K)

# ---- fields: a patchwork in perspective. World coordinates make furrows meet at the horizon.
depth = np.maximum(YF - HORIZON, 0.5)
XW = (XF - VP) / depth  # constant along lines through the vanishing point
ZW = 1 / depth

PATTERNS = [
    (G, G, lambda: True),
    (Y, O, lambda: (np.floor(XW * 22) % 2) == 0),           # orange furrows on yellow
    (G, DG, lambda: (np.floor(XW * 26) % 2) == 0),          # green furrows
    (Y, Y, lambda: True),
    (K, Y, lambda: (XF % 3 == 0) & (YF % 3 == 0)),          # stubble
    (DG, G, lambda: (XF + YF) % 2 == 0),
    (P, G, lambda: (np.floor(XW * 20) % 3) == 0),           # lavender rows
    (O, Y, lambda: (np.floor(ZW * 2400) % 2) == 0),         # rows across
    (G, Y, lambda: (XF % 4 < 2) ^ (YF % 4 < 2)),             # checks
    (G, WH, lambda: (XF % 2 == 0) & (YF % 2 == 0)),
]

ROWS = 18
row_y = [HORIZON + (H - HORIZON + 30) * (k / ROWS) ** 1.75 for k in range(ROWS + 1)]
cols = np.arange(-700, 701) * 0.55  # world X of the long field boundaries
jit = {}


def corner(k, X):
    key = (k, round(X, 3))
    if key not in jit:
        jit[key] = rng.uniform(-0.12, 0.12)
    y = row_y[k]
    return (VP + (X + jit[key]) * (y - HORIZON + 0.5), y)


fields = []
for k in range(ROWS):
    span = (W + 80) / (row_y[k + 1] - HORIZON + 0.5) / 2
    near_cols = [c for c in cols if abs(c) < span + 0.6 + abs(VP - W / 2) / (row_y[k + 1] - HORIZON + 0.5)]
    keep = [c for i, c in enumerate(near_cols) if i in (0, len(near_cols) - 1) or rng.random() < 0.62]
    for a, b in zip(keep, keep[1:]):
        quad = [corner(k, a), corner(k, b), corner(k + 1, b), corner(k + 1, a)]
        if max(x for x, _ in quad) < -20 or min(x for x, _ in quad) > W + 20:
            continue
        fields.append((k, quad))

PALE = {Y, WH, G, O, P}
paint(YF >= HORIZON, G)  # under the fields, so a gap between two reads as grass
for i, (k, quad) in enumerate(fields):
    m = poly(quad) & (YF >= HORIZON)
    on, off, pat = rng.choices(PATTERNS, weights=[4, 3, 3, 3, 2, 2, 1, 2, 2, 2])[0]
    fields[i] = (k, quad, on in PALE)
    p = pat()
    if k < 5:  # too far for texture to read
        paint(m, on)
    else:
        paint(m & (p if isinstance(p, np.ndarray) else True), on)
        if isinstance(p, np.ndarray):
            paint(m & ~p, off)

# field boundaries in black
lines = mask(lambda d: [d.polygon([(round(x), round(y)) for x, y in q], outline=1) for k, q, _ in fields if k >= 4])
paint(lines & (YF > HORIZON), K)

# ---- the river: the thread, wound down from the hills, striped blue and paper
river_pts = []
for i in range(200):
    s = i / 199
    y = HORIZON + 2 + (H - HORIZON + 30) * s**1.55
    x = VP + 40 + 230 * math.sin(s * 5.2 + 0.4) * s**1.1 + 60 * math.sin(s * 13) * s**2
    w = 1.5 + 68 * s**1.6
    river_pts.append((x, y, w))
left = [(x - w, y) for x, y, w in river_pts]
right = [(x + w, y) for x, y, w in river_pts]
river = poly(left + right[::-1])
paint(river, WH)
paint(river & ((np.floor(ZW * 2600) % 3) == 0), B)
paint(river & ((np.floor(ZW * 2600) % 3) == 1) & (XF % 2 == 0), B)
banks_m = mask(lambda d: (d.line([(round(x), round(y)) for x, y in left], fill=1), d.line([(round(x), round(y)) for x, y in right], fill=1)))
paint(banks_m, K)

# ---- running stitches: every near field gets a dashed white seam just inside its border
stitch = Image.new("L", (W, H), 0)
sd_ = ImageDraw.Draw(stitch)
for k, quad, pale in fields:
    if k < 5:
        continue
    cx = sum(x for x, _ in quad) / 4
    cy = sum(y for _, y in quad) / 4
    inset = 2.5 + 0.35 * (k - 5)
    pts = []
    for x, y in quad:
        dx, dy = cx - x, cy - y
        dl = math.hypot(dx, dy) or 1
        pts.append((x + dx / dl * inset * 1.4, y + dy / dl * inset))
    dash, gap = 3 + k * 0.45, 2 + k * 0.3
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        L = math.hypot(x1 - x0, y1 - y0)
        n = int(L // (dash + gap))
        for j in range(n):
            a, b = j * (dash + gap) / L, (j * (dash + gap) + dash) / L
            sd_.line([(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a), (x0 + (x1 - x0) * b, y0 + (y1 - y0) * b)], fill=1 if pale else 2, width=1 if k < 12 else 2)
st = np.array(stitch)
paint((st == 1) & ~river & (YF > HORIZON), K)
paint((st == 2) & ~river & (YF > HORIZON), WH)

# ---- trees: hedgerows along some boundaries, clumps in the corners, drawn back to front
trees = []
for k, quad, _ in fields:
    if k < 2:
        continue
    if rng.random() < 0.3:  # hedge along the field's far edge
        (x0, y0), (x1, y1) = quad[0], quad[1]
        n = int(abs(x1 - x0) / max(3, (k + 1) * 2.2))
        for j in range(n):
            f = (j + rng.random()) / max(n, 1)
            trees.append((x0 + (x1 - x0) * f, y0 + rng.uniform(-1, 1), 1.3 + k * 0.7))
    if rng.random() < 0.25:  # a clump
        (x0, y0), (x1, y1), (x2, y2), _ = quad
        cxm, cym = (x0 + x2) / 2, (y0 + y2) / 2
        for _ in range(rng.randint(3, 8)):
            trees.append((cxm + rng.uniform(-1, 1) * (k + 2) * 3, cym + rng.uniform(-1, 1) * (k + 1), 1.3 + k * 0.7))
trees.sort(key=lambda t_: t_[1])
river_img = Image.fromarray((river * 255).astype(np.uint8))
canvas = Image.fromarray(C, "L")
d = ImageDraw.Draw(canvas)
for x, y, r in trees:
    if 0 <= x < W and HORIZON < y < H and river_img.getpixel((int(x), int(min(y, H - 1)))) == 0:
        top = y - r * 1.6
        if r > 4:
            d.line([(x, y), (x, y - r * 0.6)], fill=K, width=max(1, int(r / 4)))
        d.ellipse([x - r, top - r, x + r, top + r], fill=DG if rng.random() < 0.4 else G, outline=K)
        if r > 3.5:  # shade: black dots on the lower right, a yellow catch light on the upper left
            for _ in range(int(r * 1.5)):
                a = rng.uniform(-0.4, 1.9)
                rr = rng.uniform(0.3, 0.8) * r
                d.point((x + math.cos(a) * rr, top + math.sin(a) * rr), fill=K)
            d.point((x - r * 0.4, top - r * 0.45), fill=Y)
            if r > 6:
                d.point((x - r * 0.4 + 1, top - r * 0.45), fill=Y)
C = np.array(canvas)
canvas = Image.fromarray(C, "L")
d = ImageDraw.Draw(canvas)


# ---- the village on the right: white houses, pink and orange roofs, a church with a spire
def house(x, y, w, h, roof):
    d.rectangle([x, y - h, x + w, y], fill=WH, outline=K)
    rh = h * 0.75
    d.polygon([(x - 2, y - h), (x + w / 2, y - h - rh), (x + w + 2, y - h)], fill=roof, outline=K)
    for wx in range(int(x + 3), int(x + w - 3), 5):
        d.rectangle([wx, y - h + 3, wx + 1, y - h + 5], fill=K)
    d.rectangle([x + w / 2 - 1, y - 5, x + w / 2 + 1, y], fill=K)


vx, vy = 1010, 512
houses = [(vx + dx, vy + dy, w, h, roof) for dx, dy, w, h, roof in [
    (-60, -8, 16, 10, P), (-38, -4, 20, 11, O), (-10, -10, 14, 9, P), (40, -6, 22, 12, O),
    (70, -2, 16, 10, P), (-50, 10, 18, 11, O), (-20, 14, 22, 12, P), (30, 12, 16, 10, P), (60, 16, 20, 11, O),
]]
for x, y, w, h, roof in sorted(houses, key=lambda h_: h_[1])[:4]:
    house(x, y, w, h, roof)
# church
cx_, cy_ = vx + 8, vy + 2
d.rectangle([cx_ - 6, cy_ - 40, cx_ + 6, cy_], fill=WH, outline=K)
d.polygon([(cx_ - 8, cy_ - 40), (cx_, cy_ - 68), (cx_ + 8, cy_ - 40)], fill=P, outline=K)
d.rectangle([cx_ - 2, cy_ - 34, cx_ + 2, cy_ - 28], fill=K)
d.rectangle([cx_ + 6, cy_ - 22, cx_ + 34, cy_], fill=WH, outline=K)
d.polygon([(cx_ + 6, cy_ - 22), (cx_ + 10, cy_ - 32), (cx_ + 36, cy_ - 32), (cx_ + 38, cy_ - 22)], fill=P, outline=K)
for wx in range(cx_ + 11, cx_ + 32, 6):
    d.rectangle([wx, cy_ - 16, wx + 2, cy_ - 9], fill=K)
for x, y, w, h, roof in sorted(houses, key=lambda h_: h_[1])[4:]:
    house(x, y, w, h, roof)

# a windmill on the left, its sails a cross-stitch
mx, my = 150, 520
d.polygon([(mx - 7, my), (mx - 4, my - 34), (mx + 4, my - 34), (mx + 7, my)], fill=WH, outline=K)
d.polygon([(mx - 6, my - 34), (mx, my - 42), (mx + 6, my - 34)], fill=O, outline=K)
for a in (40, 130, 220, 310):
    r = math.radians(a)
    ex, ey = mx + math.cos(r) * 26, my - 36 + math.sin(r) * 26
    d.line([(mx, my - 36), (ex, ey)], fill=K, width=1)
    px, py = -math.sin(r) * 4, math.cos(r) * 4
    q = [(mx + math.cos(r) * 8, my - 36 + math.sin(r) * 8), (ex, ey), (ex + px, ey + py), (mx + math.cos(r) * 8 + px, my - 36 + math.sin(r) * 8 + py)]
    d.polygon(q, fill=WH, outline=K)

out = canvas.convert("P")
out.putpalette([c for rgb in PALETTE for c in rgb] + [0] * (768 - 3 * len(PALETTE)))
out.save(sys.argv[2] if len(sys.argv) > 2 else "fields.png", optimize=True)
print("saved")
