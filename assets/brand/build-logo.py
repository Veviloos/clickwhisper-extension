"""Clickwhisper identity v2: three non-literal directions on a 512 grid."""
import math, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

FD = "/usr/share/fonts/opentype/inter/"
os.makedirs("v2", exist_ok=True)


def svg(w, h, body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{body}</svg>\n'


def words(parts, size, x, y):
    """parts = [(text, fontfile, tracking_em)] laid out on one baseline; returns (paths per part, end x)."""
    out, cur = [], x
    for text, ff, tr in parts:
        f = TTFont(FD + ff)
        gs, cmap, hmtx = f.getGlyphSet(), f.getBestCmap(), f["hmtx"]
        sc = size / f["head"].unitsPerEm
        cmds = []
        for ch in text:
            g = cmap[ord(ch)]
            pen = SVGPathPen(gs)
            gs[g].draw(TransformPen(pen, (sc, 0, 0, -sc, cur, y)))
            cmds.append(pen.getCommands())
            cur += hmtx[g][0] * sc + tr * size
        out.append(" ".join(cmds))
    return out, cur


# 1) "Incision": a calm disc with one precise diagonal slit, and the point it released.
#    Quiet mass + exact cut = quiet impact. No UI metaphor.
G1 = dict(bg="#111214", fg="#EDEAE3", acc="#FF5A1F")


def mark1(bg, fg, acc, rounded=True):
    cx, cy, r = 236, 276, 150
    a, half = math.radians(-45), math.radians(7)  # slit direction (up-right) and half-width
    p_out1 = (cx + r * math.cos(a - half), cy + r * math.sin(a - half))
    p_out2 = (cx + r * math.cos(a + half), cy + r * math.sin(a + half))
    # disc minus a thin wedge from centre to rim (drawn as one path, large arc the long way round)
    disc = (f"M{cx} {cy} L{p_out2[0]:.1f} {p_out2[1]:.1f} "
            f"A{r} {r} 0 1 1 {p_out1[0]:.1f} {p_out1[1]:.1f} Z")
    d = 212  # released point travels along the slit
    dot = (cx + d * math.cos(a) + 18, cy + d * math.sin(a) - 18)
    back = f'<rect width="512" height="512" rx="{112 if rounded else 0}" fill="{bg}"/>'
    return svg(512, 512, back + f'<path d="{disc}" fill="{fg}"/>'
               f'<circle cx="{dot[0]:.1f}" cy="{dot[1]:.1f}" r="30" fill="{acc}"/>')


def mini_mark(cx, cy, disc, dot, R=8.5):
    """The incision mark at the size of a full stop, colours swapped (disc = accent, released point = text colour)."""
    s, a, h = R / 150, math.radians(-45), math.radians(7)
    dx, dy = cx - 2, cy + 2
    p1 = (dx + R * math.cos(a - h), dy + R * math.sin(a - h))
    p2 = (dx + R * math.cos(a + h), dy + R * math.sin(a + h))
    d = f"M{dx:.2f} {dy:.2f} L{p2[0]:.2f} {p2[1]:.2f} A{R:.2f} {R:.2f} 0 1 1 {p1[0]:.2f} {p1[1]:.2f} Z"
    ox, oy = dx + (212 * math.cos(a) + 18) * s, dy + (212 * math.sin(a) - 18) * s
    return f'<path d="{d}" fill="{disc}"/><circle cx="{ox:.2f}" cy="{oy:.2f}" r="{30 * s:.2f}" fill="{dot}"/>'


# 2) Wordmark "loud/quiet": click in Black, whisper in Thin, same baseline, k and w kissing.
#    The word performs its own meaning; no symbol needed.
def mark2(bg, fg, acc, dot):
    (p1, p2), end = words([("click", "InterDisplay-Black.otf", -0.035),
                           ("whisper", "InterDisplay-Thin.otf", -0.01)], 150, 60, 205)
    back = f'<rect width="1200" height="320" fill="{bg}"/>'
    out = svg(1200, 320, back + f'<path d="{p1}" fill="{fg}"/><path d="{p2}" fill="{fg}"/>'
               + mini_mark(float(f"{end + 17:.0f}"), 196, acc, dot))
    # crop to the ink with the same 48px margin on every side, so the word sits centred in its box
    return out.replace('viewBox="0 0 1200 320" width="1200" height="320"', 'viewBox="15 46 904 238" width="904" height="238"')


def mark2_icon(bg, fg, acc):
    """Icon for the wordmark system: heavy 'c' next to a hairline 'w'."""
    (p1, p2), _ = words([("c", "InterDisplay-Black.otf", -0.06),
                         ("w", "InterDisplay-Thin.otf", 0)], 300, 70, 360)
    return svg(512, 512, f'<rect width="512" height="512" rx="112" fill="{bg}"/>'
               f'<path d="{p1}" fill="{fg}"/><path d="{p2}" fill="{fg}"/>'
               f'<rect x="420" y="336" width="24" height="24" fill="{acc}"/>')


# 3) Emblem: a solid tile with a negative-space "c" carved out and one square "pixel" in its mouth.
#    Reads as c at 16px; the pixel is the click, the open counter is the whisper.
def mark3(tile, cut):
    c_outer, c_inner = 132, 64  # square-ish c built from rounded rectangles
    body = (f'<rect width="512" height="512" rx="112" fill="{tile}"/>'
            # carved c: outer rounded square minus inner rounded square, opened on the right
            f'<path fill="{cut}" fill-rule="evenodd" d="'
            f'M{256 - c_outer + 40} {256 - c_outer} H{256 + 72} V{256 - c_inner} H{256 - c_inner + 24} '
            f'Q{256 - c_inner} {256 - c_inner} {256 - c_inner} {256 - c_inner + 24} V{256 + c_inner - 24} '
            f'Q{256 - c_inner} {256 + c_inner} {256 - c_inner + 24} {256 + c_inner} H{256 + 72} V{256 + c_outer} '
            f'H{256 - c_outer + 40} Q{256 - c_outer} {256 + c_outer} {256 - c_outer} {256 + c_outer - 40} '
            f'V{256 - c_outer + 40} Q{256 - c_outer} {256 - c_outer} {256 - c_outer + 40} {256 - c_outer} Z"/>'
            # the pixel sits in the mouth of the c
            f'<rect x="{256 + 100}" y="{256 - 32}" width="64" height="64" rx="6" fill="{cut}"/>')
    return svg(512, 512, body)


files = {
    "1-dark.svg": mark1(**G1), "1-light.svg": mark1("#EDEAE3", "#111214", "#FF5A1F"),
    "2-word-dark.svg": mark2("#0E0E0E", "#F5F3EE", "#C6FF3D", "#F5F3EE"), "2-word-light.svg": mark2("#F5F3EE", "#0E0E0E", "#4F7A00", "#0E0E0E"),
    "2-icon-dark.svg": mark2_icon("#0E0E0E", "#F5F3EE", "#C6FF3D"),
    "3-blue.svg": mark3("#2F5BFF", "#FFFFFF"), "3-dark.svg": mark3("#0A0F1F", "#2F5BFF"),
    "3-light.svg": mark3("#FFFFFF", "#0A0F1F"),
}
for n, d in files.items():
    open(f"v2/{n}", "w").write(d)
print("ok")
