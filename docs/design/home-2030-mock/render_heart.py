"""Renders a clay-style anatomical heart to a transparent PNG (voxel SDF + raymarch)."""
import sys
import numpy as np
from scipy.ndimage import map_coordinates, gaussian_filter
from PIL import Image

H = 0.0065
LO = np.array([-1.10, -1.20, -0.85])
HI = np.array([1.20, 1.60, 0.85])
N = ((HI - LO) / H).astype(int) + 1
ax = [(LO[i] + np.arange(N[i]) * H).astype(np.float32) for i in range(3)]


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def box(lo, hi):
    s = []
    for i in range(3):
        a = max(0, int((lo[i] - LO[i]) / H))
        b = min(N[i], int((hi[i] - LO[i]) / H) + 2)
        s.append(slice(a, b))
    X, Y, Z = np.meshgrid(ax[0][s[0]], ax[1][s[1]], ax[2][s[2]], indexing="ij", sparse=True)
    return tuple(s), X, Y, Z


def ellipsoid(X, Y, Z, c, r, rot=0.0):
    x, y, z = X - c[0], Y - c[1], Z - c[2]
    ca, sa = np.cos(rot), np.sin(rot)
    x, y = ca * x + sa * y, -sa * x + ca * y
    k0 = np.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2)
    k1 = np.sqrt((x / r[0] ** 2) ** 2 + (y / r[1] ** 2) ** 2 + (z / r[2] ** 2) ** 2)
    return (k0 * (k0 - 1) / np.maximum(k1, 1e-6)).astype(np.float32)


def round_cone(X, Y, Z, a, b, ra, rb):
    a, b = np.array(a, np.float32), np.array(b, np.float32)
    ba = b - a
    t = ((X - a[0]) * ba[0] + (Y - a[1]) * ba[1] + (Z - a[2]) * ba[2]) / ba.dot(ba)
    t = np.clip(t, 0, 1)
    d = np.sqrt((X - a[0] - t * ba[0]) ** 2 + (Y - a[1] - t * ba[1]) ** 2 + (Z - a[2] - t * ba[2]) ** 2)
    return (d - (ra + (rb - ra) * t)).astype(np.float32)


def cyl(X, Y, Z, a, b, r):
    """capped cylinder with softened edge"""
    a, b = np.array(a, np.float32), np.array(b, np.float32)
    L = np.linalg.norm(b - a)
    u = (b - a) / L
    h = (X - a[0]) * u[0] + (Y - a[1]) * u[1] + (Z - a[2]) * u[2]
    rad = np.sqrt(np.maximum((X - a[0]) ** 2 + (Y - a[1]) ** 2 + (Z - a[2]) ** 2 - h * h, 0))
    e = 0.012
    dx, dy = rad - r + e, np.abs(h - L / 2) - L / 2 + e
    return (np.minimum(np.maximum(dx, dy), 0) + np.sqrt(np.maximum(dx, 0) ** 2 + np.maximum(dy, 0) ** 2) - e).astype(np.float32)


def torus(X, Y, Z, c, u, R, r):
    u = np.array(u, np.float32)
    u = u / np.linalg.norm(u)
    x, y, z = X - c[0], Y - c[1], Z - c[2]
    h = x * u[0] + y * u[1] + z * u[2]
    rad = np.sqrt(np.maximum(x * x + y * y + z * z - h * h, 0))
    return (np.sqrt((rad - R) ** 2 + h * h) - r).astype(np.float32)


def bez(p, n=26):
    p = np.array(p, float)
    t = np.linspace(0, 1, n)[:, None]
    return ((1 - t) ** 3 * p[0] + 3 * (1 - t) ** 2 * t * p[1] + 3 * (1 - t) * t ** 2 * p[2] + t ** 3 * p[3])


V = np.full(tuple(N), 1.0, np.float32)


def add(d, s, k):
    V[s] = smin(V[s], d, k)


# ---- muscle body ----
print("body", flush=True)
s, X, Y, Z = box((-1.0, -1.2, -0.8), (1.0, 0.85, 0.8))
body = ellipsoid(X, Y, Z, (-0.22, -0.06, 0.04), (0.55, 0.66, 0.47), -0.28)
body = smin(body, ellipsoid(X, Y, Z, (0.24, -0.04, -0.03), (0.52, 0.64, 0.45), 0.25), 0.16)
body = smin(body, round_cone(X, Y, Z, (0.0, -0.18, 0.0), (0.16, -0.76, 0.04), 0.55, 0.23), 0.3)
body = smin(body, ellipsoid(X, Y, Z, (-0.50, 0.36, -0.02), (0.27, 0.31, 0.28), 0.35), 0.09)
body = smin(body, ellipsoid(X, Y, Z, (0.46, 0.37, -0.12), (0.30, 0.24, 0.27), -0.4), 0.08)
body = smin(body, ellipsoid(X, Y, Z, (0.0, 0.30, -0.1), (0.42, 0.28, 0.32)), 0.12)
# auricle flap over the right atrium
body = smin(body, ellipsoid(X, Y, Z, (-0.36, 0.34, 0.28), (0.24, 0.13, 0.12), 0.75), 0.04)


def groove(pts, depth, width):
    global body
    g = np.full(body.shape, 1.0, np.float32)
    for p, q in zip(pts[:-1], pts[1:]):
        g = np.minimum(g, round_cone(X, Y, Z, (p[0], p[1], 0.52), (q[0], q[1], 0.52), 0.0, 0.0))
    dist = g  # distance to a line floating in front of the surface
    body = body + depth * np.exp(-((np.sqrt((dist + 1e-6) ** 2)) / width) ** 2).astype(np.float32)


def groove_xy(pts, depth, width):
    global body
    g = np.full((X.shape[0], Y.shape[1]), 9.0, np.float32)
    x2, y2 = X[:, 0, 0][:, None], Y[0, :, 0][None, :]
    for p, q in zip(pts[:-1], pts[1:]):
        bx, by = q[0] - p[0], q[1] - p[1]
        t = np.clip(((x2 - p[0]) * bx + (y2 - p[1]) * by) / (bx * bx + by * by + 1e-9), 0, 1)
        g = np.minimum(g, np.hypot(x2 - p[0] - t * bx, y2 - p[1] - t * by))
    front = np.clip((Z[0, 0, :] + 0.25) / 0.55, 0, 1)
    body = body + (depth * np.exp(-(g / width) ** 2)[:, :, None] * front[None, None, :]).astype(np.float32)


lad = bez([(0.10, 0.30, 0), (0.30, 0.02, 0), (0.06, -0.42, 0), (0.20, -0.92, 0)], 30)[:, :2]
avg = bez([(-0.62, 0.20, 0), (-0.40, -0.04, 0), (-0.16, 0.22, 0), (0.10, 0.30, 0)], 30)[:, :2]
groove_xy(lad, 0.028, 0.06)
groove_xy(avg, 0.030, 0.05)
body = gaussian_filter(body, 4.5).astype(np.float32)
# soft muscle swells so the surface is not perfectly smooth
body += (0.0065 * np.sin(X * 13 + np.sin(Y * 7) * 1.6 + Y * 5) * np.sin(Y * 6 - X * 4 + Z * 9)).astype(np.float32)
add(body, s, 0.001)
body_full = V.copy()

# ---- great vessels ----
print("vessels", flush=True)


def pipe(path, radii, open_end=True, k=0.05, rim=True):
    path = np.array(path)
    n = len(path)
    r = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(radii)), radii)
    pad = max(radii) + 0.14
    s, X, Y, Z = box(path.min(0) - pad, path.max(0) + pad)
    cut = n - 7 if open_end else n - 1
    d = None
    for i in range(cut):
        c = round_cone(X, Y, Z, path[i], path[i + 1], r[i], r[i + 1])
        d = c if d is None else np.minimum(d, c)
    if open_end:
        end, start = path[-1], path[cut]
        u = (end - start) / np.linalg.norm(end - start)
        d = np.minimum(d, cyl(X, Y, Z, start - u * 0.01, end, r[-1]))
        if rim:
            d = smin(d, torus(X, Y, Z, end - u * 0.018, u, r[-1] * 0.93, r[-1] * 0.17), 0.014)
        d = smax(d, -cyl(X, Y, Z, end - u * 0.24, end + u * 0.1, r[-1] * 0.69), 0.012)
    old = V[s]
    new = smin(old, d.astype(np.float32), k)
    if open_end:  # keep the bore hollow where the blend would fill it
        new = np.where(cyl(X, Y, Z, end - u * 0.2, end + u * 0.1, r[-1] * 0.66) < 0, np.maximum(new, d), new)
    V[s] = new


# superior vena cava
pipe(bez([(-0.50, 0.34, -0.10), (-0.52, 0.65, -0.12), (-0.50, 0.92, -0.10), (-0.57, 1.24, -0.08)], 36), [0.16, 0.13, 0.12], k=0.07)
# aorta: rises, arches back and down
aorta = np.vstack([bez([(-0.06, 0.28, -0.02), (-0.20, 0.72, 0.04), (-0.16, 1.12, -0.04), (0.18, 1.07, -0.14)], 30),
                   bez([(0.18, 1.07, -0.14), (0.44, 1.02, -0.24), (0.54, 0.86, -0.36), (0.50, 0.40, -0.42)], 24)[1:]])
pipe(aorta, [0.19, 0.18, 0.165, 0.14], open_end=False, k=0.06)
pipe(bez([(-0.12, 0.98, 0.0), (-0.16, 1.14, 0.01), (-0.20, 1.26, 0.03), (-0.27, 1.45, 0.06)]), [0.105, 0.09, 0.088], k=0.035)
pipe(bez([(0.08, 1.06, -0.10), (0.07, 1.20, -0.07), (0.07, 1.32, -0.04), (0.07, 1.50, 0.0)]), [0.095, 0.08, 0.078], k=0.035)
pipe(bez([(0.30, 1.01, -0.18), (0.33, 1.15, -0.16), (0.37, 1.27, -0.12), (0.46, 1.42, -0.06)]), [0.095, 0.082, 0.08], k=0.035)
# pulmonary trunk, crossing in front, and its right-hand branch
pipe(bez([(0.12, 0.20, 0.24), (0.00, 0.52, 0.42), (0.18, 0.76, 0.34), (0.40, 0.76, 0.18)], 30), [0.22, 0.175, 0.15], open_end=False, k=0.05)
pipe(bez([(0.34, 0.76, 0.22), (0.52, 0.76, 0.14), (0.64, 0.78, 0.12), (0.84, 0.86, 0.18)]), [0.145, 0.118, 0.115], k=0.04)
pipe(bez([(0.26, 0.66, 0.30), (0.46, 0.50, 0.40), (0.58, 0.40, 0.40), (0.73, 0.28, 0.55)], 30), [0.15, 0.135, 0.138], k=0.045)
# pulmonary veins and inferior vena cava
pipe(bez([(0.50, 0.40, -0.18), (0.66, 0.50, -0.16), (0.74, 0.54, -0.14), (0.92, 0.56, -0.10)]), [0.10, 0.078, 0.076], k=0.045)
pipe(bez([(-0.58, 0.42, -0.14), (-0.70, 0.52, -0.16), (-0.76, 0.56, -0.18), (-0.90, 0.62, -0.18)]), [0.09, 0.07, 0.07], k=0.04)
pipe(bez([(-0.50, 0.02, -0.28), (-0.58, -0.20, -0.30), (-0.62, -0.34, -0.30), (-0.66, -0.52, -0.30)]), [0.14, 0.105, 0.10], k=0.05)

base = V.copy()

# ---- coronary vessels draped over the surface ----
print("coronaries", flush=True)
zs = ax[2]


def surface_z(x, y):
    i, j = (x - LO[0]) / H, (y - LO[1]) / H
    col = map_coordinates(base, [np.full(len(zs), i), np.full(len(zs), j), np.arange(len(zs))], order=1)
    inside = np.nonzero(col < 0)[0]
    return None if len(inside) == 0 else zs[inside[-1]]


C = np.full(tuple(N), 1.0, np.float32)
rng = np.random.default_rng(7)


def drape(pts2, r0, r1):
    pts = []
    for x, y in pts2:
        z = surface_z(x, y)
        if z is None:
            break
        pts.append((x, y, z))
    if len(pts) < 4:
        return
    pts = np.array(pts)
    pts[1:-1, 2] = (pts[:-2, 2] + 2 * pts[1:-1, 2] + pts[2:, 2]) / 4
    r = np.linspace(r0, r1, len(pts))
    pts[:, 2] -= r * 0.38
    for i in range(len(pts) - 1):
        lo = np.minimum(pts[i], pts[i + 1]) - r[i] - 0.05
        hi = np.maximum(pts[i], pts[i + 1]) + r[i] + 0.05
        s, X, Y, Z = box(lo, hi)
        C[s] = np.minimum(C[s], round_cone(X, Y, Z, pts[i], pts[i + 1], r[i], r[i + 1]))


def wander(start, ang, length, r0, depth):
    n = max(6, int(length / 0.022))
    x, y = start
    pts, a = [(x, y)], ang
    for i in range(n):
        a += rng.normal(0, 0.17) + 0.12 * (ang - a)
        x += np.cos(a) * length / n
        y += np.sin(a) * length / n
        pts.append((x, y))
        if depth > 0 and i > 2 and i % 5 == 3:
            side = 1 if (i // 5) % 2 else -1
            wander((x, y), a + side * rng.uniform(0.6, 1.05), length * rng.uniform(0.34, 0.55) * (1 - i / n * 0.5), r0 * 0.58 * (1 - i / n * 0.4), depth - 1)
    drape(pts, r0, max(0.0045, r0 * 0.3))


def trunk(pts, r0, r1, every, lengths, spread, depth=1):
    drape(pts, r0, r1)
    for n, i in enumerate(range(3, len(pts) - 3, every)):
        t = i / len(pts)
        d = pts[i + 1] - pts[i - 1]
        a = np.arctan2(d[1], d[0])
        side = 1 if n % 2 else -1
        wander(tuple(pts[i]), a + side * spread, lengths * (1 - 0.55 * t), r0 * 0.55 * (1 - 0.5 * t), depth)


trunk(bez([(0.09, 0.33, 0), (0.34, 0.00, 0), (0.02, -0.42, 0), (0.22, -0.88, 0)], 46)[:, :2], 0.042, 0.012, 7, 0.50, 0.85, 2)
trunk(bez([(0.07, 0.29, 0), (-0.18, 0.22, 0), (-0.40, -0.05, 0), (-0.66, 0.16, 0)], 36)[:, :2], 0.039, 0.017, 7, 0.40, 1.25, 2)
trunk(bez([(-0.40, 0.03, 0), (-0.46, -0.22, 0), (-0.30, -0.46, 0), (-0.16, -0.70, 0)], 34)[:, :2], 0.030, 0.009, 6, 0.34, 0.9, 1)
trunk(bez([(0.14, 0.24, 0), (0.40, 0.20, 0), (0.58, 0.02, 0), (0.60, -0.28, 0)], 30)[:, :2], 0.032, 0.010, 6, 0.34, 0.8, 1)

muscle = smin(V, C, 0.016)

# ---- render ----
print("render", flush=True)
W, Hh, SS = 880, 1040, 2
VIEW_X = (-1.08, 1.12)
px = (VIEW_X[1] - VIEW_X[0]) / W
VIEW_Y = (0.25 - px * Hh / 2, 0.25 + px * Hh / 2)
w, h = W * SS, Hh * SS
xs = VIEW_X[0] + (np.arange(w) + 0.5) * px / SS
ys = VIEW_Y[1] - (np.arange(h) + 0.5) * px / SS


def sample(vol, p):
    q = (p - LO[:, None]) / H
    return map_coordinates(vol, q, order=1, mode="constant", cval=1.0, prefilter=False)


def unit(v):
    v = np.array(v, float)
    return v / np.linalg.norm(v)


key = unit((-0.55, 0.65, 0.55))
fill = unit((0.85, 0.05, 0.45))
back = unit((0.35, 0.45, -0.82))
view = np.array((0, 0, 1.0))
rgb = np.zeros((h, w, 3), np.float32)
alpha = np.zeros((h, w), np.float32)


def lin(c):
    return (np.array(c) / 255.0) ** 2.2


CORAL, VESSEL, DEEP = lin((226, 68, 66)), lin((244, 108, 96)), lin((150, 30, 52))

for y0 in range(0, h, 160):
    gy, gx = np.meshgrid(ys[y0:y0 + 160], xs, indexing="ij")
    n = gx.size
    ox, oy = gx.ravel(), gy.ravel()
    z = np.full(n, 0.84)
    live = np.arange(n)
    hit = np.zeros(n, bool)
    for _ in range(150):
        if live.size == 0:
            break
        p = np.stack([ox[live], oy[live], z[live]])
        d = sample(muscle, p)
        got = d < 0.0012
        hit[live[got]] = True
        z[live] -= np.where(got, 0, np.clip(d * 0.7, 0.002, 0.08))
        live = live[~got & (z[live] > -0.84)]
    idx = np.nonzero(hit)[0]
    if idx.size == 0:
        continue
    p = np.stack([ox[idx], oy[idx], z[idx]])
    e = H * 1.15
    nrm = np.stack([sample(muscle, p + np.eye(3)[i][:, None] * e) - sample(muscle, p - np.eye(3)[i][:, None] * e) for i in range(3)])
    nrm /= np.maximum(np.linalg.norm(nrm, axis=0), 1e-6)
    # ambient occlusion
    ao = np.zeros(idx.size)
    for i, t in enumerate((0.025, 0.05, 0.09, 0.15, 0.23)):
        ao += np.maximum(t - sample(muscle, p + nrm * t), 0) / t * (0.34 - i * 0.045)
    ao = np.clip(1 - ao, 0.16, 1)
    # soft shadow toward the key light
    sh = np.ones(idx.size)
    t = np.full(idx.size, 0.03)
    for _ in range(34):
        d = sample(muscle, p + nrm * 0.008 + key[:, None] * t)
        sh = np.minimum(sh, np.clip(9 * d / t, 0, 1))
        t += np.clip(d, 0.015, 0.09)
    sh = 0.28 + 0.72 * sh
    isv = np.clip((0.012 - sample(C, p)) / 0.012, 0, 1)
    outer = np.clip((sample(base, p) - 0.0) / 0.014, 0, 1)
    isv = np.maximum(isv, outer)
    # inside of the open vessels is darker
    bore = np.clip((0.55 - ao) * 3, 0, 1)
    alb = CORAL[:, None] * (1 - isv) + VESSEL[:, None] * isv
    alb = alb * (1 - bore * 0.55) + DEEP[:, None] * bore * 0.55
    mott = (np.sin(p[0] * 31 + np.sin(p[1] * 23) * 2) * np.sin(p[1] * 37 + np.sin(p[2] * 19) * 2) * np.sin(p[2] * 29 + p[0] * 11))
    alb = alb * (1 + 0.055 * mott)
    ndk = nrm.T @ key
    wrap = np.clip((ndk + 0.42) / 1.42, 0, 1)
    sky = 0.5 + 0.5 * nrm[1]
    lightc = (lin((255, 244, 236))[:, None] * (1.38 * wrap * sh)
              + lin((196, 176, 255))[:, None] * (0.58 * np.clip(nrm.T @ fill, 0, 1) * ao)
              + (lin((205, 190, 255))[:, None] * sky + lin((150, 96, 120))[:, None] * (1 - sky)) * (0.52 * ao))
    col = alb * lightc
    # translucent glow at the terminator
    col += lin((255, 70, 56))[:, None] * (0.13 * np.clip(1 - np.abs(ndk) * 2.4, 0, 1) * ao)
    hv = unit(key + view)
    spec = np.clip(nrm.T @ hv, 0, 1)
    col += (0.30 * spec ** 38 * sh + 0.07 * spec ** 8 * sh)[None, :]
    hv2 = unit(fill + view)
    col += lin((225, 215, 255))[:, None] * (0.22 * np.clip(nrm.T @ hv2, 0, 1) ** 55)
    rim = np.clip(1 - nrm[2], 0, 1) ** 2.6
    col += lin((200, 175, 255))[:, None] * (rim * (0.30 + 0.75 * np.clip(nrm.T @ back, 0, 1)) * ao)
    col = col / (1 + col * 0.20) * 1.14
    out = np.clip(col, 0, 1) ** (1 / 2.2)
    yy, xx = np.unravel_index(idx, gx.shape)
    rgb[y0 + yy, xx] = out.T
    alpha[y0 + yy, xx] = 1
    print(y0, flush=True)

pre = np.dstack([rgb * alpha[..., None], alpha])
pre = pre.reshape(Hh, SS, W, SS, 4).mean((1, 3))
a = pre[..., 3:4]
img = np.dstack([pre[..., :3] / np.maximum(a, 1e-4), a])
Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8), "RGBA").save(sys.argv[1], optimize=True)
print("saved")
