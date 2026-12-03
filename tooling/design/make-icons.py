"""Draws the app icons from the brand mark (a pulse line in a violet circle). Needs Pillow.

    python tooling/design/make-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
TOP, BOTTOM = (138, 92, 242), (91, 43, 216)
# The path of the mark in a 24 x 24 box: M3 12h4l3-7 4 14 3-7h4
PULSE = [(3, 12), (7, 12), (10, 5), (14, 19), (17, 12), (21, 12)]


def icon(size, full_bleed):
    big = size * 4
    gradient = Image.new('RGBA', (1, big))
    for y in range(big):
        t = y / (big - 1)
        gradient.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
    face = gradient.resize((big, big))
    if not full_bleed:
        mask = Image.new('L', (big, big), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, big - 1, big - 1), fill=255)
        face.putalpha(mask)
    # Maskable icons may be cropped to the central 80%, so the mark is drawn smaller there.
    scale = big * (0.56 if full_bleed else 0.66) / 24
    points = [((x - 12) * scale + big / 2, (y - 12) * scale + big / 2) for x, y in PULSE]
    width = round(2.2 * scale)
    pen = ImageDraw.Draw(face)
    pen.line(points, fill='white', width=width, joint='curve')
    for x, y in (points[0], points[-1]):
        pen.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill='white')
    return face.resize((size, size), Image.LANCZOS)


for name, size, full_bleed in [
    ('apps/web/public/icons/icon-192.png', 192, False),
    ('apps/web/public/icons/icon-512.png', 512, False),
    ('apps/web/public/icons/icon-maskable-512.png', 512, True),
    ('apps/console/src/app/icon.png', 512, False),
]:
    icon(size, full_bleed).save(ROOT / name, optimize=True)
    print(name)
