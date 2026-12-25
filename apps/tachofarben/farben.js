'use strict';
/**
 * farben.js - Farben, Vorlagen und was je Fahrmodus gilt. Reine Logik, ohne Auto.
 *
 * Ein Schema: { von, bis, zahlen, mitte } ('#rrggbb'; von: unten am Ring, bis: oben, mitte: nur Vorlagen) oder { bmw: true } (nichts faerben).
 * Es gibt eins fuer alle Modi und, wenn gewollt, je Modus ein eigenes.
 */
const MODES = [['alle', 'Alle'], ['comfort', 'Comfort'], ['sport', 'Sport'], ['plus', 'Sport Plus'], ['eco', 'Eco Pro']];
const WHITE = '#ffffff', N = 24;
const hex = (r, g, b) => '#' + [r, g, b].map((x) => ('0' + Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16)).slice(-2)).join('');
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** Voll gesaettigte Farbe; h in Grad. Blau etwas heller, sonst ist es auf dem dunklen Tacho kaum zu sehen. */
function hue(h) {
    const f = (n) => { const k = (n + h / 60) % 6; return 1 - Math.max(0, Math.min(1, Math.min(k, 4 - k))); };
    const c = [f(5), f(3), f(1)], blue = Math.max(0, 1 - Math.abs(h - 240) / 45) * 0.2;
    return hex(c[0] + (1 - c[0]) * blue, c[1] + (1 - c[1]) * blue, c[2]);
}
const WHEEL = Array.from({ length: N }, (x, i) => hue(i * 360 / N));
const ROW = WHEEL.concat([WHITE]);
const PRESETS = [
    { name: 'Neon', von: '#ff00bf', bis: '#3333ff', zahlen: '#ffffff' },
    { name: 'M-Verlauf', von: '#ff9a1a', mitte: '#ff5a10', bis: '#e01010', zahlen: '#ffffff' },
    { name: 'M-Streifen', von: '#40a8ff', mitte: '#2030e0', bis: '#ff1020', zahlen: '#ffffff' },
    { name: 'Eis', von: '#c8f4ff', mitte: '#30b0ff', bis: '#1840ff', zahlen: '#ffffff' },
    { name: 'Abendrot', von: '#ffa020', mitte: '#ff2870', bis: '#8a20ff', zahlen: '#ffffff' },
    { name: 'Polarlicht', von: '#20f080', mitte: '#10c0e0', bis: '#9040ff', zahlen: '#ffffff' },
    { name: 'Gift', von: '#e0ff10', mitte: '#50f020', bis: '#00b070', zahlen: '#ffffff' },
    { name: 'BMW original', bmw: true },
];
const HEX = /^#[0-9a-f]{6}$/;
const valid = (s) => !!s && (s.bmw === true || [s.von, s.bis, s.zahlen, s.mitte || s.von].every((c) => typeof c === 'string' && HEX.test(c)));
const clean = (s) => (s.bmw ? { bmw: true } : Object.assign({ von: s.von, bis: s.bis, zahlen: s.zahlen }, s.mitte ? { mitte: s.mitte } : {}));
const key = (s) => (s.bmw ? 'bmw' : s.von + (s.mitte || '') + s.bis + s.zahlen);

/** FES-Fahrmodus (Name oder Zahl) -> 'comfort' | 'sport' | 'plus' | 'eco' | null. Zahlen wie in bimmer-lab/apps (MIT). */
const WIRE = { 1: 'sport', 2: 'plus', 3: 'sport', 4: 'comfort', 5: 'comfort', 6: 'comfort', 7: 'eco', 8: 'eco', 9: 'eco', 10: 'comfort' };
function modeOf(raw) {
    if (typeof raw === 'number' || /^\d+$/.test(String(raw))) return WIRE[Number(raw)] || null;
    const u = String(raw || '').toUpperCase();
    if (/^SPORT/.test(u)) return /PLUS|EXPERT/.test(u) ? 'plus' : 'sport';
    return /^ECO/.test(u) ? 'eco' : /^(COMFORT|ADAPTIVE)/.test(u) ? 'comfort' : null;
}

class Schemes {
    constructor(saved) {
        const d = saved || {};
        this.alle = valid(d.alle) ? clean(d.alle) : clean(PRESETS[0]); this.own = {};
        MODES.slice(1).forEach((m) => { if (d.own && valid(d.own[m[0]])) this.own[m[0]] = clean(d.own[m[0]]); });
    }
    get(m) { return this.own[m] || this.alle; }
    put(m, s) { if (m === 'alle') this.alle = clean(s); else this.own[m] = clean(s); }
    /** Eine Farbe aendern; aus "BMW original" wird dabei wieder ein Farbschema. */
    change(m, part, c) { const s = this.get(m), n = Object.assign({}, s.bmw ? { von: WHITE, bis: WHITE, zahlen: WHITE } : s, { [part]: c }); if (part !== 'zahlen') delete n.mitte; this.put(m, n); }
    like(m) { delete this.own[m]; }
    json() { return { alle: this.alle, own: this.own }; }
}
const blend = (p, q, t) => p.map((x, i) => Math.round(Math.sqrt(x * x * (1 - t) + q[i] * q[i] * t)));
function hsv(c) { const [r, g, b] = c.map((x) => x / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b); return [d ? 60 * (v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4) : 0, v ? d / v : 0, v]; }
/** Farbe zwischen a und b: auf dem kurzen Weg ueber den Farbkreis (Rot nach Blau ueber Lila); mit Weiss direkt gemischt. */
function mix(a, b, t) {
    const p = rgb(a), q = rgb(b), x = hsv(p), y = hsv(q);
    if (a === b || x[1] < 0.35 || y[1] < 0.35) return blend(p, q, t);
    const h = (x[0] + (((y[0] - x[0]) % 360 + 540) % 360 - 180) * t + 360) % 360, s = x[1] + (y[1] - x[1]) * t, v = x[2] + (y[2] - x[2]) * t;
    const f = (n) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(1, k, 4 - k)))); };
    return [f(5), f(3), f(1)];
}
/** Der Verlauf eines Schemas; t 0..1 von unten nach oben. */
const fade = (s, t) => (!s.mitte ? mix(s.von, s.bis, t) : t < 0.5 ? blend(rgb(s.von), rgb(s.mitte), t * 2) : blend(rgb(s.mitte), rgb(s.bis), t * 2 - 1));
const css = (c) => hex(c[0] / 255, c[1] / 255, c[2] / 255);
module.exports = { MODES, WHEEL, ROW, WHITE, PRESETS, Schemes, modeOf, mix, fade, css, rgb, key, valid };
