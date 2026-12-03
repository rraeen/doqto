import sys, os
import numpy as np
here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, "render_heart.py")).read()
helpers = src[:src.index("V = np.full(tuple(N), 1.0")]
renderer = src[src.index("# ---- render ----"):]
which, OUTPATH = sys.argv[1], sys.argv[2]
exec(helpers)
V = np.full(tuple(N), 1.0, np.float32)
C = np.full(tuple(N), 1.0, np.float32)
s, X, Y, Z = box((-1.05, -1.15, -0.8), (1.1, 1.5, 0.8))
if which == "lungs":
    def lobe(side):
        c = side * 0.50
        d = ellipsoid(X, Y, Z, (c, -0.10, 0), (0.42, 0.88, 0.38), side * 0.17)
        d = smin(d, ellipsoid(X, Y, Z, (side * 0.56, -0.42, 0), (0.43, 0.52, 0.38)), 0.15)
        d = smax(d, (0.085 - side * X).astype(np.float32), 0.14)
        d = smax(d, -ellipsoid(X, Y, Z, (side * 0.33, -1.12, 0), (0.6, 0.40, 0.8), side * 0.22), 0.08)
        if side > 0:
            d = smax(d, -ellipsoid(X, Y, Z, (0.02, -0.55, 0.25), (0.30, 0.34, 0.5)), 0.1)
        return d
    body = smin(lobe(-1), lobe(1), 0.02)
    for a, b, c, sd in [(-0.55, 0.02, 0.28, -1), (-0.50, -0.38, 0.15, -1), (0.5, -0.08, -0.55, 1)]:
        line = Y - (b + c * (X - a) * 1.0 + 0.05 * np.sin(X * 9))
        body = body + (0.032 * np.exp(-(line / 0.028) ** 2) * (sd * X > 0.1)).astype(np.float32)
    body = gaussian_filter(body, 1.6).astype(np.float32)
    body += (0.004 * np.sin(X * 21 + np.sin(Y * 11)) * np.sin(Y * 17 + Z * 9)).astype(np.float32)
    V[s] = body
    base = V.copy()
    def tube(path, r0, r1):
        global d_all
        r = np.linspace(r0, r1, len(path))
        for i in range(len(path) - 1):
            sl, x, y, z = box(np.minimum(path[i], path[i + 1]) - r0 - 0.05, np.maximum(path[i], path[i + 1]) + r0 + 0.05)
            C[sl] = np.minimum(C[sl], round_cone(x, y, z, path[i], path[i + 1], r[i], r[i + 1]))
    tube(bez([(0, 1.30, 0.06), (0, 1.0, 0.08), (0, 0.65, 0.14), (0, 0.38, 0.22)]), 0.085, 0.085)
    for k in range(9):
        y = 1.24 - k * 0.09
        tube(np.array([(-0.075, y, 0.12), (0, y, 0.17), (0.075, y, 0.12)]), 0.020, 0.020)
    rng = np.random.default_rng(3)
    def branch(p, ang, ln, r, depth):
        e = (p[0] + np.cos(ang) * ln, p[1] + np.sin(ang) * ln, p[2] + (0.07 if depth > 2 else 0.0))
        tube(bez([p, (p[0] + np.cos(ang + 0.3) * ln * 0.35, p[1] + np.sin(ang + 0.3) * ln * 0.35, e[2]), (p[0] + np.cos(ang - 0.1) * ln * 0.7, p[1] + np.sin(ang - 0.1) * ln * 0.7, e[2]), e], 12), r, r * 0.66)
        if depth:
            for turn in (-0.62, 0.55):
                branch(e, ang + turn + rng.uniform(-0.2, 0.2), ln * rng.uniform(0.68, 0.82), r * 0.64, depth - 1)
    branch((0, 0.38, 0.22), np.pi + 0.72, 0.36, 0.07, 3)
    branch((0, 0.38, 0.22), -0.72, 0.36, 0.07, 3)
    muscle = smin(V, C, 0.02)
else:
    body = ellipsoid(X, Y, Z, (0.0, 0.22, 0.0), (0.92, 0.66, 0.60), 0.0)
    body = smin(body, ellipsoid(X, Y, Z, (-0.42, 0.08, 0.08), (0.52, 0.48, 0.52)), 0.12)
    body = smin(body, ellipsoid(X, Y, Z, (0.22, -0.18, 0.18), (0.55, 0.30, 0.45), -0.12), 0.07)
    wx = X + 0.10 * np.sin(7.1 * Y + 4.3 * Z) + 0.045 * np.sin(13 * Z + 9 * X)
    wy = Y + 0.10 * np.sin(6.3 * Z + 5.1 * X) + 0.045 * np.sin(12 * X + 10 * Y)
    wz = Z + 0.10 * np.sin(6.9 * X + 4.7 * Y)
    g = np.sin(13 * wx) * np.cos(13 * wy) + np.sin(13 * wy) * np.cos(13 * wz) + np.sin(13 * wz) * np.cos(13 * wx)
    body = body + (0.062 * np.exp(-(g / 0.36) ** 2)).astype(np.float32)
    sylv = Y - (-0.02 + 0.36 * (X + 0.25) + 0.04 * np.sin(11 * X))
    body = body + (0.075 * np.exp(-(sylv / 0.032) ** 2) * ((X > -0.45) & (X < 0.5))).astype(np.float32)
    body = gaussian_filter(body, 1.1).astype(np.float32)
    cereb = ellipsoid(X, Y, Z, (0.50, -0.40, -0.02), (0.38, 0.25, 0.42), 0.12)
    cereb = cereb + (0.018 * np.exp(-(np.sin(46 * (Y - 0.25 * (X - 0.5) ** 2)) / 0.45) ** 2)).astype(np.float32)
    body = smin(body, cereb.astype(np.float32), 0.025)
    body = smin(body, round_cone(X, Y, Z, (0.14, -0.30, -0.02), (0.30, -0.92, -0.02), 0.17, 0.10), 0.06)
    V[s] = body
    base = V.copy()
    muscle = V
exec(renderer.replace('sys.argv[1]', 'OUTPATH'))
