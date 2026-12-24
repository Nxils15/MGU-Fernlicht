'use strict';
/**
 * pulls.js - Vollgasfahrten erkennen, auswerten und vergleichen. Nur Rechnen (testbar), keine Hardware.
 *
 * Eine Fahrt zaehlt, wenn in einem Gang mindestens SPAN U/min und MIN_MS am Stueck mit Vollgas gefahren wurden. Die
 * Leistung kommt aus Beschleunigung, Tempo und Gewicht (physics.js). Der Absolutwert haengt an Gewicht und Verlusten,
 * der Vergleich vorher/nachher kaum.
 */
const Phys = require('./physics');
const num = (x) => typeof x === 'number' && isFinite(x);
const SPAN = 1500, MIN_MS = 1800, FULL = 85, PS = 735.49875, CDA = 0.66, CRR = 0.013;
const mean = (a) => { const v = a.filter(num); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
const max = (a) => { const v = a.filter(num); return v.length ? Math.max.apply(null, v) : null; };
const min = (a) => { const v = a.filter(num); return v.length ? Math.min.apply(null, v) : null; };
const r1 = (x, d) => (num(x) ? Math.round(x * Math.pow(10, d)) / Math.pow(10, d) : null);

/**
 * push(s) mit jedem neuen Messwert: s = { t (ms), rpm, v (km/h), g, ecu (Nm|null), gear, pedal (0..100|null) }.
 * onStart() beim Beginn, onEnd(pull|null, grund) am Ende; pull = { pts, pre, k, full }.
 */
class Recorder {
    constructor(onStart, onEnd) { this.onStart = onStart; this.onEnd = onEnd; this.recent = []; this.pull = null; }
    push(s) {
        const last = this.recent[this.recent.length - 1];
        if (last && (s.t < last.t || s.t - last.t > 600)) { this.recent = []; if (this.pull) this.finish(); }       // Luecke in den Daten
        this.recent.push(s);
        while (this.recent.length && s.t - this.recent[0].t > Phys.PRE_MS + 1000) this.recent.shift();
        const known = num(s.pedal), hard = s.v > 15 && s.rpm > 1200 && (known ? s.pedal >= FULL && s.g > 0.03 : s.g > 0.12);
        if (hard) {
            if (!this.pull) { this.pull = { segs: [], pre: this.recent.filter((x) => x.t < s.t - 200 && x.t >= s.t - Phys.PRE_MS - 200) }; this.onStart(s.t); }
            const k = s.rpm / s.v; let seg = this.pull.segs[this.pull.segs.length - 1];
            if (!seg || Math.abs(k - seg.k) / seg.k > 0.04) { seg = { k, pts: [] }; this.pull.segs.push(seg); }
            seg.k += (k - seg.k) * 0.1; seg.pts.push(s); this.pull.lastHard = s.t; this.pull.known = known;
        } else if (this.pull && (s.t - this.pull.lastHard > 500 || (known && s.pedal < 60))) this.finish();
    }
    finish() {
        const p = this.pull; this.pull = null;
        const span = (g) => g.pts[g.pts.length - 1].rpm - g.pts[0].rpm, dur = (g) => g.pts[g.pts.length - 1].t - g.pts[0].t;
        const good = p.segs.filter((g) => g.pts.length > 20 && span(g) >= SPAN && dur(g) >= MIN_MS).sort((a, b) => dur(b) - dur(a))[0];
        if (!good) return this.onEnd(null, 'zu kurz: mindestens ' + SPAN + ' U/min in einem Gang');
        // Gang: vom Auto gemeldet, sonst aus Drehzahl/Tempo
        const gears = {}; good.pts.forEach((s) => { if (s.gear) gears[s.gear] = (gears[s.gear] || 0) + 1; });
        const gear = Object.keys(gears).sort((a, b) => gears[b] - gears[a])[0];
        return this.onEnd({ pts: good.pts, pre: good === p.segs[0] ? p.pre : [], k: good.k, gear: gear ? +gear : null, full: p.known ? true : null }, null);
    }
}

/** Aus einer Fahrt und den Motorwerten dazu eine Zusammenfassung zum Speichern. dme: [{ t, boost, target, rail, knock, iat }]. */
function summarize(pull, dme, o) {
    const p = pull.pts, a = p[0], z = p[p.length - 1];
    const r = Phys.analyse(p, pull.pre, { m: o.weight, loss: o.loss, cda: CDA, rho: Phys.airDensity(o.outside, num(o.baro) ? o.baro * 100 : null), crr: CRR, accel: 'fused', inertia: Phys.inertia('petrol'), cf: null });
    if (!r || r.curve.length < 8) return null;
    const rpmAt = (t) => { let x = p[0]; for (const s of p) { if (s.t > t) break; x = s; } return x.rpm; };
    // der Lader braucht nach dem Gasgeben einen Moment: erst danach zaehlen Druck und Klopfen
    const D = (dme || []).filter((d) => d.t >= a.t - 300 && d.t <= z.t + 200), late = D.filter((d) => d.t >= a.t + 900 && rpmAt(d.t) >= 2500);
    // Soll und Ist: aus derselben Antwort, oder kurz nacheinander gelesen
    const dev = []; let ist = null;
    late.forEach((d) => { if (num(d.boost)) ist = d; if (num(d.target) && ist && d.t - ist.t < 700) dev.push(ist.boost - d.target); });
    const rel = (k) => max(late.map((d) => (num(d[k]) ? d[k] - (num(o.baro) ? o.baro : 1.013) : null)));
    const ecu = max(r.curve.filter((c) => c.ecu > 30).map((c) => c.ecu)), ecuP = max(r.curve.filter((c) => c.ecu > 30).map((c) => c.ecu * c.rpm * Math.PI / 30 / PS));
    return {
        gear: pull.gear, k: r1(pull.k, 2), full: pull.full, v0: Math.round(a.v), v1: Math.round(z.v), r0: Math.round(a.rpm), r1: Math.round(z.rpm), ms: Math.round(z.t - a.t),
        curve: r.curve.map((c) => [c.rpm, r1(c.p / PS, 1), r1(c.t, 1), num(c.ecu) && c.ecu > 30 ? r1(c.ecu, 1) : null]),
        ps: r1(r.peakP / PS, 1), psAt: r.peakPrpm, nm: r1(r.peakT, 0), nmAt: r.peakTrpm, ecuNm: r1(ecu, 0), ecuPs: r1(ecuP, 0), slope: r1(r.slope, 2),
        boost: r1(rel('boost'), 2), target: r1(rel('target'), 2), dev: dev.length >= 3 ? r1(mean(dev), 3) : null,
        rail: late.filter((d) => num(d.rail)).length >= 3 ? r1(mean(late.map((d) => d.rail)), 0) : null, railMin: r1(min(late.map((d) => d.rail)), 0),
        knock: late.some((d) => num(d.knock)) ? r1(max(late.map((d) => (num(d.knock) ? Math.abs(d.knock) : null))), 1) : null,
        iat0: r1((D.filter((d) => num(d.iat))[0] || {}).iat, 0), iat1: r1((D.filter((d) => num(d.iat)).pop() || {}).iat, 0), reads: D.length,
        oil: r1(o.oil, 0), coolant: r1(o.coolant, 0), outside: r1(o.outside, 0), weight: o.weight, loss: o.loss,
    };
}

/** Gehoeren zwei Fahrten zum selben Gang? (gleiche Uebersetzung, 4 %: haengt nicht am gemeldeten Gang) */
const sameGear = (a, b) => Math.abs(a.k - b.k) / b.k < 0.04;

/** Mittlere Kurve mehrerer Fahrten: nur wo mindestens die Haelfte gemessen hat. */
function average(runs) {
    if (!runs.length) return null;
    const bins = {}; runs.forEach((r) => r.curve.forEach((c) => { (bins[c[0]] = bins[c[0]] || []).push(c); }));
    const curve = Object.keys(bins).map(Number).sort((a, b) => a - b).filter((b) => bins[b].length * 2 >= runs.length).map((b) => [b, mean(bins[b].map((c) => c[1])), mean(bins[b].map((c) => c[2])), mean(bins[b].map((c) => c[3]))]);
    if (!curve.length) return null;
    const pk = curve.reduce((a, c) => (c[1] > a[1] ? c : a)), tk = curve.reduce((a, c) => (c[2] > a[2] ? c : a)), m = (k) => mean(runs.map((r) => r[k]));
    const all = runs.map((r) => r.ps), spread = runs.length > 1 ? (max(all) - min(all)) / 2 : null;
    return { n: runs.length, k: mean(runs.map((r) => r.k)), gear: runs[0].gear, curve, ps: pk[1], psAt: pk[0], nm: tk[2], nmAt: tk[0], spread, ecuNm: m('ecuNm'), ecuPs: m('ecuPs'), dev: m('dev'), rail: m('rail'), railMin: m('railMin'), knock: m('knock'), boost: m('boost'), iat0: m('iat0'), iat1: m('iat1'), outside: m('outside') };
}

/** Aufheben je Motorstand: die ersten 10 (Referenz) und die neuesten 30. Ein Streckentag verdraengt so nie die Serie. */
function prune(runs) {
    const keep = (tag) => { const r = runs.filter((x) => x.tag === tag); return r.length > 40 ? r.slice(0, 30).concat(r.slice(-10)) : r; };
    const k = keep('serie').concat(keep('stage1')); return runs.filter((r) => k.indexOf(r) >= 0);
}

/** Vorher und nachher im selben Gang: der Gang, fuer den es auf beiden Seiten am meisten Fahrten gibt. */
function compare(runs) {
    const A = runs.filter((r) => r.tag === 'serie'), B = runs.filter((r) => r.tag === 'stage1'); let best = null;
    runs.forEach((r) => {
        const a = A.filter((x) => sameGear(x, r)), b = B.filter((x) => sameGear(x, r)), score = Math.min(a.length, b.length) * 100 + a.length + b.length;
        if (!best || score > best.score) best = { score, a, b };
    });
    if (!best) return { a: null, b: null, dPs: null, dNm: null };
    // ueberhitzte oder auffaellige Fahrten verfaelschen den Vergleich: nur nehmen, wenn es sonst keine gibt
    const good = (l) => { const g = l.filter((r) => r.level !== 'crit' && !(r.iat1 > 60) && !(r.oil >= 125)); return (g.length ? g : l).slice(0, 10); };
    const a = average(good(best.a)), b = average(good(best.b));
    return { a, b, dPs: a && b ? b.ps - a.ps : null, dNm: a && b ? b.nm - a.nm : null, dEcu: a && b && num(a.ecuNm) && num(b.ecuNm) ? b.ecuNm - a.ecuNm : null };
}

module.exports = { Recorder, summarize, average, compare, prune, sameGear, mean, max, min, num, SPAN, FULL, PS };
