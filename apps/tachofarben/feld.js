'use strict';
/**
 * feld.js - wo auf dem Tacho welche Farbe hinkommt. Rechnet drei kleine Bilder ueber das ganze Panel (1920x720):
 *   tint  480x180 RGBA  womit BMWs eigene Pixel multipliziert werden (Weiss: bleibt, wie es ist)
 *   ring  240x90  RGBA  Farbe des gezeichneten Leuchtrings
 *   glow  960x360 1 Byte  wie stark der Leuchtring deckt
 * Der Abstand jedes Punkts zum Umriss (geom.js) wird einmal je Ausrichtung gerechnet, eine neue Farbe geht dann schnell.
 */
const GEOM = require('./geom');
const F = require('./farben');
const W = 1920, H = 720;
const TINT = [480, 180], RING = [240, 90], GLOW = [960, 360];
const SIDES = { L: { x: 0, y: 24, w: 860, h: 616 }, R: { x: 1060, y: 24, w: 860, h: 616 } };
// Ab hier (y) nichts zeichnen: deckt eine App unten die Gangstufe ab, legt der Tacho einen schwarzen Kasten darueber, der bis
// zum naechsten Abstellen bleibt. Der M-Tacho ist dort strenger (ab 646, beobachtet von Hyperionism/idrive7-cockpit-plus).
const UNTEN = 640;
// nie anfassen: Tempo, Gang, Tempolimit/Abstandstempomat, AUTO H, PARK, Mitte (bis auf die obersten Zahlen), Leiste unten
const CUTS = [[350, 312, 712, 410], [1220, 304, 1456, 410], [488, 420, 720, 660], [1766, 166, 1873, 205], [1824, 215, 1903, 251],
    [752, 0, 1184, 720], [718, 122, 1202, 720], [0, 660, 1920, 720]];
// w: wie weit das Leuchten nach innen reicht; box: halbe Breite und Hoehe der Zahlen
const DIALS = [
    { k: 'speedo', side: 'L', s0: 340, s1: 1539, w: 44, box: [36, 15] },
    { k: 'tach', side: 'R', s0: 336, s1: 1535, w: 44, box: [20, 20], red: [1320, 1536] },     // ab 6500 U/min
    { k: 'fuel', side: 'L', s0: 0, s1: 230, w: 18, box: [29, 15], small: true, red: [204, 300] },  // unter 1/8
    { k: 'oil', side: 'R', s0: 0, s1: 294, w: 18, box: [33, 15], small: true, red: [0, 36] },
];
const RINGZONE = 1, NUMZONE = 2, RIMZONE = 3, RIM = 7, FADE = 14, NEEDLE_NUM = 90, NEEDLE_RING = 130;       // RIM: bis hier geht BMWs Rand (px nach innen)
const inCut = (x, y) => CUTS.some((c) => x >= c[0] && x < c[2] && y >= c[1] && y < c[3]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Ausrichtung einer Seite: { x, y (px), z (Groesse in %) } um die Mitte der Seite. */
const place = (side, adj) => { const a = (adj && adj[side]) || {}, S = SIDES[side], z = 1 + (a.z || 0) / 100, cx = S.x + S.w / 2, cy = 345; return (x, y) => [cx + (x - cx) * z + (a.x || 0), cy + (y - cy) * z + (a.y || 0)]; };

function shapes(adj, small) {
    return DIALS.filter((d) => small || !d.small).map((d) => {
        const P = place(d.side, adj), pts = GEOM[d.k].pts.map((p) => [p[0]].concat(P(p[1], p[2])));
        return Object.assign({ pts }, d);
    });
}
/** Naechster Punkt des Umrisses: [Abstand mit Vorzeichen (innen > 0), Bogenlaenge]. */
function nearest(d, x, y) {
    let best = 1e9, s = 0, sg = 1;
    const p = d.pts;
    for (let i = 1; i < p.length; i++) {
        const ax = p[i - 1][1], ay = p[i - 1][2], bx = p[i][1] - ax, by = p[i][2] - ay, px = x - ax, py = y - ay;
        const t = clamp((px * bx + py * by) / (bx * bx + by * by || 1), 0, 1), dx = px - bx * t, dy = py - by * t, q = dx * dx + dy * dy;
        if (q < best) { best = q; s = p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t; sg = bx * py - by * px; }
    }
    return [Math.sqrt(best) * (sg * d.inner >= 0 ? 1 : -1), s];
}
/** Innen ist, wo die Zahlen stehen: welche Seite des Umrisses das ist, sagt die erste Zahl. */
function prepare(list, adj) {
    list.forEach((d) => {
        const P = place(d.side, adj), z = 1 + ((adj && adj[d.side] && adj[d.side].z) || 0) / 100, all = GEOM[d.k].numerals.map((n) => P(n[1], n[2]));
        d.inner = 1; if (nearest(d, all[0][0], all[0][1])[0] < 0) d.inner = -1;
        // wo die Zahlen liegen: je Zahl Stelle am Umriss, Abstand der nahen und der fernen Kante
        d.nums = all.map((n) => {
            const q = nearest(d, n[0], n[1]); let p = d.pts[0];
            d.pts.forEach((r) => { if (Math.abs(r[0] - q[1]) < Math.abs(p[0] - q[1])) p = r; });
            const l = Math.hypot(n[0] - p[1], n[1] - p[2]) || 1, half = (Math.abs(n[0] - p[1]) * d.box[0] + Math.abs(n[1] - p[2]) * d.box[1]) / l * z;
            return { s: q[1], near: Math.max(d.small ? 10 : 22, q[0] - half - 3), far: q[0] + half + 5 };
        }).sort((a, b) => a.s - b.s);
        const xs = d.pts.map((p) => p[1]).concat(all.map((n) => n[0])), ys = d.pts.map((p) => p[2]).concat(all.map((n) => n[1])), m = 45;
        d.bounds = [Math.min.apply(null, xs) - m, Math.min.apply(null, ys) - m, Math.max.apply(null, xs) + m, Math.max.apply(null, ys) + m];
        d.most = Math.max.apply(null, d.nums.map((n) => n.far)) + FADE;
    });
    return list;
}
/** Naher und ferner Rand der Zahlen an der Stelle s. */
function band(d, s) {
    const n = d.nums;
    if (s <= n[0].s) return n[0];
    for (let i = 1; i < n.length; i++) if (s <= n[i].s) { const t = (s - n[i - 1].s) / (n[i].s - n[i - 1].s || 1); return { near: n[i - 1].near + (n[i].near - n[i - 1].near) * t, far: n[i - 1].far + (n[i].far - n[i - 1].far) * t }; }
    return n[n.length - 1];
}
/** Leuchten auf dem grossen Drehzahlmesser geht bis zur 8 durch: BMWs roter und gelber Rand bleibt darueber zu sehen. */
const inRed = (d, o) => o.keepRed && d.small && d.red;
/** Der Teil des Rings, der gefaerbt wird. */
const onRing = (d, s, o) => s >= d.s0 && s <= d.s1 && !(o.keepRed && d.red && s >= d.red[0] && s <= d.red[1]);
const share = (d, s) => { const t = clamp((s - d.s0) / (d.s1 - d.s0), 0, 1); return d.small ? 1 - t : t; };

class Feld {
    /** o: { adj, keepRed, small, base } */
    constructor(o) { this.o = o; this.shapes = prepare(shapes(o.adj, o.small), o.adj); this.near = this._near(); this.zones = this._zones(); }
    _each(size, fn) { const kx = W / size[0], ky = H / size[1]; for (let j = 0; j < size[1]; j++) for (let i = 0; i < size[0]; i++) fn(j * size[0] + i, (i + 0.5) * kx, (j + 0.5) * ky); }
    _hit(x, y) {
        let hit = null;
        // die kleinen Uhren liegen aussen am grossen Umriss: wer naeher dran ist, gewinnt
        this.shapes.forEach((d) => {
            if (x < d.bounds[0] || x > d.bounds[2] || y < d.bounds[1] || y > d.bounds[3]) return;
            const q = nearest(d, x, y);
            if (q[0] < -10 || q[0] > d.most) return;
            const e = Math.abs(q[0]);
            if (!hit || e < hit.e) hit = { d, sd: q[0], s: q[1], e };
        });
        return hit;
    }
    /** Grobes Bild fuer das Leuchten: Anteil am Verlauf und ob der Ring in der Naehe ist. */
    _near() {
        const n = RING[0] * RING[1], t = new Uint8Array(n), close = new Uint8Array(n);
        this._each(RING, (i, x, y) => { const h = this._hit(x, y); if (h) { t[i] = Math.round(share(h.d, h.s) * 255); if (h.sd < h.d.w + 12) close[i] = 1; } });
        return { t, close };
    }
    /** Je Bildpunkt: Zone, Anteil am Verlauf (0..255) und wie stark gefaerbt wird (f, 0..255: weiche Raender). */
    _zones() {
        const n = TINT[0] * TINT[1], z = new Uint8Array(n), t = new Uint8Array(n), f = new Uint8Array(n);
        this._each(TINT, (i, x, y) => {
            if (inCut(x, y)) return;
            const h = this._hit(x, y);
            if (!h) return;
            const d = h.d, b = band(d, h.s), l = d.nums, on = h.s > l[0].s - 40 && h.s < l[l.length - 1].s + 50;
            t[i] = Math.round(share(d, h.s) * 255);
            if (h.sd >= b.near && on) {
                const k = clamp((b.far + FADE - h.sd) / FADE, 0, 1) * clamp((h.s - l[0].s + 40) / 12, 0, 1);
                if (k > 0) { z[i] = NUMZONE; f[i] = Math.round(k * 255); }
            } else if (h.sd < Math.min(b.near, d.w + 6) && onRing(d, h.s, this.o)) { z[i] = h.sd < (d.small ? 4 : RIM) ? RIMZONE : RINGZONE; f[i] = 255; }
        });
        return { z, t, f };
    }
    /** Farbtabelle des Verlaufs, 256 Stufen. */
    _ramp(s) { const r = new Uint8Array(768); for (let i = 0; i < 256; i++) { const c = F.fade(s, i / 255); r[i * 3] = c[0]; r[i * 3 + 1] = c[1]; r[i * 3 + 2] = c[2]; } return r; }
    /** ringToo: Striche und Leuchtbereich faerben, rimToo: auch BMWs Rand; sides (Test): { L: '#..', R: '#..' } statt des Schemas auf den Zahlen */
    tint(s, ringToo, rimToo, sides) {
        const { z, t, f } = this.zones, out = Buffer.alloc(z.length * 4, 255), ramp = this._ramp(s), n = F.rgb(s.zahlen), test = sides && { L: F.rgb(sides.L), R: F.rgb(sides.R) };
        for (let i = 0; i < z.length; i++) {
            if (!z[i]) continue;
            const o = i * 4, k = t[i] * 3;
            const c = test ? test[i % TINT[0] < TINT[0] / 2 ? 'L' : 'R'] : z[i] === NUMZONE ? n : (z[i] === RINGZONE ? ringToo : rimToo) ? [ramp[k], ramp[k + 1], ramp[k + 2]] : null;
            // Rot nie ganz wegnehmen: sonst waere BMWs rote Nadel vor gruenen oder blauen Farben dunkel
            const low = test ? 0 : z[i] === NUMZONE ? NEEDLE_NUM : NEEDLE_RING;
            if (c) for (let j = 0; j < 3; j++) out[o + j] = Math.round(255 - (255 - (j ? c[j] : Math.max(low, c[0]))) * f[i] / 255);
        }
        return out;
    }
    ring(s) {
        const t = this.near.t, out = Buffer.alloc(t.length * 4, 255), ramp = this._ramp(s);
        for (let i = 0; i < t.length; i++) for (let j = 0; j < 3; j++) out[i * 4 + j] = ramp[t[i] * 3 + j];
        return out;
    }
    /** Das Leuchten: innen am Rand am staerksten, zu den Zahlen hin auslaufend. line: nur die Kante, als Justierlinie ohne Luecken. */
    glow(line) {
        const out = Buffer.alloc(GLOW[0] * GLOW[1]);
        this._each(GLOW, (i, x, y) => {
            if (inCut(x, y)) return;
            // nur dort genau rechnen, wo das grobe Bild den Ring in der Naehe hat
            if (!this.near.close[(y / (H / RING[1]) | 0) * RING[0] + (x / (W / RING[0]) | 0)]) return;
            const h = this._hit(x, y);
            if (!h || h.sd > h.d.w + 2 || !(line ? h.s >= h.d.s0 && h.s <= h.d.s1 : h.s >= h.d.s0 && h.s <= h.d.s1 && !(inRed(h.d, this.o) && h.s >= h.d.red[0] && h.s <= h.d.red[1]))) return;
            if (line) { out[i] = Math.round(clamp(2.4 - Math.abs(h.sd), 0, 1) * 255); return; }
            const d = h.d, w = Math.min(d.w, band(d, h.s).near), r = inRed(d, this.o), end = Math.min(h.s - d.s0, d.s1 - h.s, r ? (h.s < r[0] ? r[0] - h.s : h.s - r[1]) : 99);
            const a = clamp((h.sd - 2) / 5, 0, 1) * (h.sd < w * 0.4 ? 1 : Math.pow(clamp(1 - (h.sd - w * 0.4) / (w * 0.6), 0, 1), 1.5)) * clamp(end / 14, 0, 1);
            out[i] = Math.round(a * 255);
        });
        return out;
    }
}
/**
 * Das Messbild (r8, halbe Groesse des Tachos): ein Gitter alle 120 Punkte, jedes Feld mit Spalte und Reihe. Auf einem Foto
 * ist damit abzulesen, wo ein fremder Platz unsere Ebene hinzeichnet, wie gross, und was er abschneidet. Es hoert bei UNTEN auf.
 */
function mark() {
    const w = 960, h = 360, step = 60, o = Buffer.alloc(w * h), font = ['7,5,5,5,7', '2,6,2,2,7', '7,1,7,4,7', '7,1,3,1,7', '5,5,7,1,1', '7,4,7,1,7', '7,4,7,5,7', '7,1,1,1,1', '7,5,7,5,7', '7,5,7,1,7'].map((q) => q.split(',').map(Number));
    const box = (x0, y0, bw, bh, v) => { for (let y = Math.max(0, y0); y < Math.min(h, y0 + bh); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + bw); x++) o[y * w + x] = v; };
    for (let x = 0; x < w; x += step) box(x, 0, 1, h, 170);
    for (let y = 0; y < h; y += step) box(0, y, w, 1, 170);
    box(0, 0, w, 3, 255); box(0, UNTEN / 2 - 3, w, 3, 255); box(0, 0, 3, h, 255); box(w - 3, 0, 3, h, 255);
    const put = (d, x, y) => font[d].forEach((bits, r) => { for (let c = 0; c < 3; c++) if (bits & (4 >> c)) box(x + c * 3, y + r * 3, 3, 3, 255); });
    for (let r = 0; r < h / step; r++) for (let c = 0; c < w / step; c++) {
        const x = c * step + 8, y = r * step + 8;
        put(Math.floor(c / 10), x, y); put(c % 10, x + 12, y); if (r < 5) put(r, x + 32, y + 18);
    }
    o.fill(0, w * UNTEN / 2);
    return o;
}
module.exports = { mark, UNTEN, Feld, SIDES, TINT, RING, GLOW, DIALS, W, H, share, onRing, place, GEOM };
