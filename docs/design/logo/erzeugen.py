# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.67.0", "brotli==1.1.0", "uharfbuzz==0.56.4"]
# ///
"""Erzeugt die Logo-Entwürfe (TCG-1) aus den Tokens von `calm` und der Schrift Inter.

Aufruf im App-Checkout: `uv run docs/design/logo/erzeugen.py`
Farben kommen ausschließlich aus `modules/themes/calm/theme.json`, die Wortmarke aus
`node_modules/@fontsource-variable/inter` (OFL) als Pfade, damit kein SVG eine Schrift braucht.
"""
import io
import json
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent
THEME = json.loads((ROOT / 'modules/themes/calm/theme.json').read_text())
INTER = ROOT / 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'
NAME = 'Packbinder'
MODES = ('light', 'dark')
FILE_MODE = {'light': 'hell', 'dark': 'dunkel'}


def c(mode: str, token: str) -> str:
    return THEME['modes'][mode][token]


# ---------------------------------------------------------------- Wortmarke

def wordmark(weight: int, size: float, tracking_em: float, split: int | None = None) -> tuple[list[str], float]:
    """Formt NAME in Inter mit Gewicht `weight`; Rückgabe: Pfade (bei `split` zwei Teile) und Breite in Einheiten."""
    tt = TTFont(io.BytesIO(INTER.read_bytes()))
    tt.flavor = None  # HarfBuzz liest kein WOFF2: erst entpacken
    raw = io.BytesIO()
    tt.save(raw)
    data = raw.getvalue()
    face = hb.Face(data)
    font = hb.Font(face)
    font.set_variations({'wght': weight})
    buf = hb.Buffer()
    buf.add_str(NAME)
    buf.guess_segment_properties()
    hb.shape(font, buf, {'kern': True, 'liga': True})
    static = instantiateVariableFont(TTFont(io.BytesIO(data)), {'wght': weight})
    glyphs = static.getGlyphSet()
    order = static.getGlyphOrder()
    upm = static['head'].unitsPerEm
    scale = size / upm
    track = tracking_em * upm
    parts = ['', '']
    x = 0.0
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        name = order[info.codepoint]
        pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.2f}'.rstrip('0').rstrip('.'))
        glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, (x + pos.x_offset) * scale, 0)))
        parts[1 if split is not None and info.cluster >= split else 0] += pen.getCommands()
        x += pos.x_advance + track
    width = (x - track) * scale
    return [p for p in parts if p], width


def cap_height(size: float) -> float:
    tt = TTFont(io.BytesIO(INTER.read_bytes()))
    return tt['OS/2'].sCapHeight * size / tt['head'].unitsPerEm


# ---------------------------------------------------------------- Bildzeichen (Raster 48 × 48)

def rrect(x, y, w, h, r, fill, extra=''):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"{extra}/>'


def n(v: float) -> str:
    return f'{v:g}'


def leaves_paths(small: bool) -> list[tuple[str, str, float]]:
    """Geometrie von Richtung A ohne Masken: (Pfad, Token, Deckkraft der einfarbigen Fassung) von hinten nach vorn.

    Hintere Blätter sind nur als sichtbarer Streifen gezeichnet (bis zur Fuge vor dem nächsten Blatt), die Lochung
    des vorderen Blatts ist per `evenodd` ausgespart. So kann `src/components/app/brand.tsx` dieselben Pfade mit
    Token-Farben nutzen. Klein (16–23 px): zwei Blätter, ohne Lochung.
    """
    if small:
        sheets, gap = [(5, 9, 24, 30, 4, 'border', .45), (17, 3, 26, 42, 5, 'primary', 1)], 2.5
    else:
        sheets, gap = [(5, 10, 22, 28, 4, 'border', .35), (13, 6.5, 22, 35, 4, 'muted-foreground', .6), (21, 3, 22, 42, 5, 'primary', 1)], 2
    out = []
    for i, (x, y, w, h, r, tok, o) in enumerate(sheets):
        if i + 1 < len(sheets):  # sichtbarer Streifen: links gerundet, rechts gerade an der Fuge
            cut = sheets[i + 1][0] - gap
            d = (f'M{n(x + r)} {n(y)}H{n(cut)}V{n(y + h)}H{n(x + r)}A{n(r)} {n(r)} 0 0 1 {n(x)} {n(y + h - r)}'
                 f'V{n(y + r)}A{n(r)} {n(r)} 0 0 1 {n(x + r)} {n(y)}Z')
        else:
            d = (f'M{n(x + r)} {n(y)}H{n(x + w - r)}A{n(r)} {n(r)} 0 0 1 {n(x + w)} {n(y + r)}V{n(y + h - r)}'
                 f'A{n(r)} {n(r)} 0 0 1 {n(x + w - r)} {n(y + h)}H{n(x + r)}A{n(r)} {n(r)} 0 0 1 {n(x)} {n(y + h - r)}'
                 f'V{n(y + r)}A{n(r)} {n(r)} 0 0 1 {n(x + r)} {n(y)}Z')
            if not small:
                d += ''.join(f'M{n(x + 3.5)} {cy}a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z' for cy in (12, 24, 36))
        out.append((d, tok, o))
    return out


def mark_leaves(mode: str | None, small: bool, uid: str) -> str:
    """Richtung A „Blätter“: versetzte Binderblätter, das vordere mit Lochung."""
    f = (lambda t: c(mode, t)) if mode else (lambda t: 'currentColor')
    return ''.join(f'<path d="{d}" fill="{f(tok)}"' + ('' if mode or o == 1 else f' opacity="{o}"')
                   + (' fill-rule="evenodd"' if tok == 'primary' else '') + '/>' for d, tok, o in leaves_paths(small))


def mark_pockets(mode: str | None, small: bool, uid: str) -> str:
    """Richtung B „Neunerseite“: neun Kartenfächer einer Binderseite, eines hervorgehoben."""
    f = (lambda t: c(mode, t)) if mode else (lambda t: 'currentColor')
    w, h, gx, gy = (12.5, 13.5, 2.25, 3) if small else (12, 13, 3, 3)
    x0 = (48 - 3 * w - 2 * gx) / 2
    y0 = (48 - 3 * h - 2 * gy) / 2
    out = []
    for row in range(3):
        for col in range(3):
            hi = (row, col) == (1, 1)
            extra = '' if mode or hi else ' opacity="0.4"'
            out.append(rrect(round(x0 + col * (w + gx), 2), round(y0 + row * (h + gy), 2), w, h, 2.5 if small else 2.5,
                             f('primary' if hi else 'border'), extra))
    return ''.join(out)


def crimp(x0: float, x1: float, y: float, teeth: int, amp: float, down: bool) -> str:
    """Gezackte Siegelkante eines Packs von x0 nach x1 (oben) bzw. zurück (unten)."""
    step = (x1 - x0) / teeth
    pts = []
    xs = [x0 + i * step for i in range(teeth + 1)]
    if not down:
        for i in range(teeth):
            pts += [(xs[i] + step / 2, y), (xs[i + 1], y + amp)]
    else:
        for i in range(teeth, 0, -1):
            pts += [(xs[i] - step / 2, y), (xs[i - 1], y - amp)]
    return ''.join(f'L{px:.2f} {py:.2f}' for px, py in pts)


def mark_pack(mode: str | None, small: bool, uid: str) -> str:
    """Richtung C „Pack-P“: Pack-Silhouette mit Siegelkanten, ausgespartes P (Pack + Binder)."""
    f = (lambda t: c(mode, t)) if mode else (lambda t: 'currentColor')
    x0, x1, top, bot = 6, 42, 2, 46
    teeth, amp = (4, 3.5) if small else (6, 3)
    shape = (f'M{x0} {top + amp}' + crimp(x0, x1, top, teeth, amp, False)
             + f'L{x1} {bot - amp}' + crimp(x0, x1, bot, teeth, amp, True) + 'Z')
    # P aus Stamm und Bauch: Strichstärke s, Höhe ph, Breite pw; der Bauch endet in einem Halbkreis.
    s, ph, pw = (6.5, 28, 21) if small else (6, 24, 19)
    py = 24 - ph / 2
    px = 24 - pw / 2 - 1
    bowl_h = 18.2 if small else 16
    r = bowl_h / 2
    bx = px + pw - r
    ir = r - s
    p = (f'M{px} {py}H{bx}A{r} {r} 0 0 1 {bx} {py + bowl_h}H{px + s}V{py + ph}H{px}Z'
         f'M{px + s} {py + s}H{bx}A{ir:.2f} {ir:.2f} 0 0 1 {bx} {py + bowl_h - s}H{px + s}Z')
    return (f'<defs><mask id="{uid}-p"><rect width="48" height="48" fill="#fff"/>'
            f'<path d="{p}" fill="#000" fill-rule="evenodd"/></mask></defs>'
            f'<path d="{shape}" fill="{f("primary")}" mask="url(#{uid}-p)" stroke-linejoin="round"/>')


CHOSEN = 'a-blaetter'
DIRECTIONS = {
    'a-blaetter': {'title': 'Richtung A · Blätter', 'mark': mark_leaves, 'weight': 600, 'tracking': -0.01, 'split': None},
    'b-neunerseite': {'title': 'Richtung B · Neunerseite', 'mark': mark_pockets, 'weight': 600, 'tracking': -0.01, 'split': 4},
    'c-pack-p': {'title': 'Richtung C · Pack-P', 'mark': mark_pack, 'weight': 700, 'tracking': -0.02, 'split': None},
}


def svg(w: float, h: float, body: str, title: str, extra: str = '') -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2f} {h:.2f}" width="{w:.0f}" height="{h:.0f}"'
            f' role="img" aria-label="{title}"{extra}><title>{title}</title>{body}</svg>\n')


def wordmark_body(d: dict, mode: str | None, size: float, baseline: float, x: float) -> tuple[str, float]:
    parts, width = wordmark(d['weight'], size, d['tracking'], d['split'])
    if mode is None:
        fills = ['currentColor', 'currentColor']
    elif d['split'] is not None:
        fills = [c(mode, 'primary'), c(mode, 'foreground')]
    else:
        fills = [c(mode, 'foreground')] * 2
    body = ''.join(f'<path transform="translate({x:.2f} {baseline:.2f})" fill="{fills[i]}" d="{p}"/>' for i, p in enumerate(parts))
    return body, width


def build() -> None:
    H = 48
    size = 24 / cap_height(1)  # Versalhöhe = halbe Zeichenhöhe
    base = 36
    gap = 12
    for key, d in DIRECTIONS.items():
        target = OUT / key
        target.mkdir(exist_ok=True)
        for mode in (*MODES, None):
            suffix = FILE_MODE[mode] if mode else 'einfarbig'
            uid = f'{key[0]}{suffix[0]}'
            mark = d['mark'](mode, False, uid)
            (target / f'zeichen-{suffix}.svg').write_text(svg(H, H, mark, f'Packbinder {d["title"]}'))
            wm, ww = wordmark_body(d, mode, size, base, 0)
            (target / f'wortmarke-{suffix}.svg').write_text(svg(ww, H, wm, 'Packbinder'))
            wm2, _ = wordmark_body(d, mode, size, base, H + gap)
            (target / f'logo-{suffix}.svg').write_text(svg(H + gap + ww, H, mark + wm2, 'Packbinder'))
            if mode:
                small = d['mark'](mode, True, uid + 's')
                (target / f'favicon-{suffix}.svg').write_text(svg(H, H, small, 'Packbinder'))
        # Ein Favicon, das dem Gerät folgt: beide Fassungen, per Media-Query umgeschaltet.
        light, dark = d['mark']('light', True, key[0] + 'fl'), d['mark']('dark', True, key[0] + 'fd')
        style = '<style>.d{display:none}@media (prefers-color-scheme:dark){.l{display:none}.d{display:inline}}</style>'
        (target / 'favicon.svg').write_text(svg(H, H, f'{style}<g class="l">{light}</g><g class="d">{dark}</g>', 'Packbinder'))
        if key == CHOSEN:  # Favicon der App (Next-Dateikonvention, landet im Standalone-Build)
            (ROOT / 'src/app/icon.svg').write_text((target / 'favicon.svg').read_text())
    comparison()


def comparison() -> None:
    """Vergleichsblatt aller Richtungen: hell/dunkel, einfarbig, Favicon 16/32/48 px, Browser-Tab."""
    L, D = THEME['modes']['light'], THEME['modes']['dark']
    rows = []
    for key, d in DIRECTIONS.items():
        fav = ''.join(
            f'<div class="fav {m}">' + ''.join(f'<img src="{key}/favicon-{FILE_MODE[m]}.svg" width="{s}" height="{s}" alt="">' for s in (16, 32, 48))
            + f'<span class="tab"><img src="{key}/favicon-{FILE_MODE[m]}.svg" width="16" height="16" alt="">Packbinder</span></div>'
            for m in MODES)
        mono = (OUT / key / 'zeichen-einfarbig.svg').read_text().replace('width="48" height="48"', 'width="48" height="48" aria-hidden="true"')
        mono_d = mono.replace('mask id="', 'mask id="x').replace('url(#', 'url(#x')
        chosen = ' · gewählt (Oliver, 23.10.2026)' if key == CHOSEN else ''
        rows.append(f'''<section><h2>{d["title"]}{chosen}</h2>
<div class="grid">
<div class="tile light"><img src="{key}/logo-hell.svg" height="48" alt="Logo hell"></div>
<div class="tile dark"><img src="{key}/logo-dunkel.svg" height="48" alt="Logo dunkel"></div>
<div class="tile light marks"><img src="{key}/zeichen-hell.svg" width="96" alt=""><span class="mono l">{mono}</span><img src="{key}/wortmarke-hell.svg" height="24" alt=""></div>
<div class="tile dark marks"><img src="{key}/zeichen-dunkel.svg" width="96" alt=""><span class="mono d">{mono_d}</span><img src="{key}/wortmarke-dunkel.svg" height="24" alt=""></div>
</div>
<div class="favs">{fav}</div></section>''')
    html = f'''<!doctype html>
<html lang="de"><head><meta charset="utf-8"><title>Packbinder · Logo-Richtungen (Entwurf TCG-1)</title>
<style>
@font-face{{font-family:Inter;src:url(../../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900}}
body{{margin:0;padding:32px;font-family:Inter,system-ui,sans-serif;background:{L["muted"]};color:{L["foreground"]};width:1216px}}
h1{{font-size:22px;margin:0 0 4px}} p.sub{{margin:0 0 24px;color:{L["muted-foreground"]};font-size:14px}}
section{{background:{L["card"]};border:1px solid {L["border"]};border-radius:10px;padding:20px 24px;margin-bottom:20px}}
h2{{font-size:16px;margin:0 0 14px}}
.grid{{display:grid;grid-template-columns:1fr 1fr;gap:12px}}
.tile{{border-radius:10px;padding:28px;display:flex;align-items:center;gap:28px;min-height:60px}}
.light{{background:{L["background"]};border:1px solid {L["border"]}}} .dark{{background:{D["background"]};border:1px solid {D["border"]}}}
.mono.l{{color:{L["foreground"]}}} .mono.d{{color:{D["foreground"]}}}
.favs{{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}}
.fav{{display:flex;align-items:end;gap:20px;padding:16px 28px;border-radius:10px}}
.fav.light{{color:{L["foreground"]}}} .fav.dark{{color:{D["foreground"]}}}
.tab{{margin-left:auto;display:inline-flex;align-items:center;gap:8px;font-size:12px;padding:8px 14px;border-radius:8px 8px 0 0}}
.fav.light .tab{{background:{L["secondary"]}}} .fav.dark .tab{{background:{D["secondary"]}}}
img{{display:block;image-rendering:auto}}
</style></head><body>
<h1>Packbinder · Logo-Richtungen</h1>
<p class="sub">Entwurf zu TCG-1. Farben aus dem Theme <code>calm</code> (hell und dunkel), Wortmarke Inter als Pfade. Je Richtung: Logo hell/dunkel, Bildzeichen farbig und einfarbig, Wortmarke, Favicon 16/32/48 px und im Browser-Tab.</p>
{"".join(rows)}
</body></html>
'''
    (OUT / 'vergleich.html').write_text(html)


if __name__ == '__main__':
    build()
