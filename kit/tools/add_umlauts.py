#!/usr/bin/env python3
"""ä ö ü Ä Ö Ü fuer kit/runtime/fonts (label, bold, light): die Punkte des ü aus den spanischen Schriften des Kits
(kit/localization/fonts/es) ueber die vorhandenen Buchstaben gesetzt. Einmal gelaufen; der Build braucht es nicht."""
import base64, hashlib, json, os, zlib
from PIL import Image, ImageChops
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
load = lambda p: json.load(open(p, encoding='utf-8'))
def img(s): return Image.frombytes('L', (s['atlasW'], s['atlasH']), zlib.decompress(base64.b64decode(s['alpha'])))
for fam in ('label', 'bold', 'light'):
    p = os.path.join(R, 'runtime', 'fonts', fam + '.json'); f = load(p); es = load(os.path.join(R, 'localization', 'fonts', 'es', fam + '.json'))
    for s, e in zip(f['sizes'], es['sizes']):
        if str(ord('ü')) not in e['glyphs'] or str(ord('ü')) in s['glyphs']: continue
        a, b = img(s), img(e); new = []
        for ch, base, src in (('ä', 'a', 'ü'), ('ö', 'o', 'ü'), ('ü', 'u', 'ü'), ('Ä', 'A', 'Ü'), ('Ö', 'O', 'Ü'), ('Ü', 'U', 'Ü')):
            gu = e['glyphs'][str(ord(src))]; gb = s['glyphs'][str(ord(base))]; lo = e['glyphs'][str(ord('u' if src == 'ü' else 'U'))]
            full = b.crop((gu[0], gu[1], gu[0] + gu[2], gu[1] + gu[3]))
            dots = full.crop((0, 0, gu[2], max(1, lo[5] - gu[5])))            # alles ueber dem Buchstaben
            box = dots.getbbox(); dots = dots.crop(box); top = gu[5] + box[1]
            body = a.crop((gb[0], gb[1], gb[0] + gb[2], gb[1] + gb[3]))
            x = round((gb[2] - dots.width) / 2); left = min(0, x); w = max(gb[2], x + dots.width) - left; h = gb[5] + gb[3] - top
            g = Image.new('L', (w, h), 0); g.paste(body, (-left, gb[5] - top)); layer = Image.new('L', (w, h), 0); layer.paste(dots, (x - left, 0))
            new.append((ch, ImageChops.lighter(g, layer), gb[4] + left, top, gb[6]))
        W, x, y, row, place = s['atlasW'], 0, s['atlasH'], 0, []
        for n in new:
            if x + n[1].width + 1 > W: x, y, row = 0, y + row + 1, 0
            place.append((x, y)); x += n[1].width + 1; row = max(row, n[1].height)
        H = y + row + 1; assert H <= 1024, (fam, s['size'], H)
        out = Image.new('L', (W, H), 0); out.paste(a, (0, 0))
        for n, (x, y) in zip(new, place): out.paste(n[1], (x, y)); s['glyphs'][str(ord(n[0]))] = [x, y, n[1].width, n[1].height, n[2], n[3], n[4]]
        s['atlasH'] = H; s['alpha'] = base64.b64encode(zlib.compress(out.tobytes(), 9)).decode()
    f['cacheKey'] = hashlib.sha256(json.dumps(f['sizes']).encode()).hexdigest()[:16]
    json.dump(f, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(fam, [(s['size'], s['atlasH']) for s in f['sizes']])
