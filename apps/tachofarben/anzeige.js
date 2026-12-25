'use strict';
/**
 * anzeige.js - Ersatz fuer BMWs rechtes Feld (Bordcomputer, Reifen). BMW schaltet dieses Feld (Platz 0x200) ab, sobald
 * irgendeine App ueber den ganzen Tacho zeichnet; das laesst sich nicht verhindern. Darum zeigt die App die Werte selbst,
 * die BC-Taste am Blinkerhebel blaettert (nur mitgelesen). Werte: live.js und KombiIF.
 *
 * Umrechnung KombiIF und BC-Taste nach M Track (MIT, Copyright (c) 2026 markwwd; siehe NOTICE).
 */
const { Live, WHEELS } = require('./live');
const { Canvas } = require('./kit/canvas');
const num = (x) => typeof x === 'number' && isFinite(x);
const BOX = { x: 1280, y: 422, w: 340, h: 124 };
const PAGES = [['reifen', 'Reifen'], ['verbrauch', 'Verbrauch'], ['fahrt', 'Fahrt'], ['motor', 'Motor']];
const KOMBI = 'de.bmw.infotainment.KombiIF', LIGHT = 'de.bmw.body.Light', BC = 0x40, PRESS_MS = 1200;
const dec = (x, n) => (num(x) ? x.toFixed(n).replace('.', ',') : '--');

/** Verbrauch in l/100 km aus der im Auto eingestellten Einheit. */
function liters(x, unit) {
    const u = String(unit === undefined || unit === null ? '' : unit).toUpperCase();
    if (!num(x) || x <= 0 || u === '7' || /UNGUELTIG|UNBEFUELLT|INVALID/.test(u)) return null;
    return u === '3' || /MPG_*US/.test(u) ? 235.2146 / x : u === '2' || /MPG_*UK/.test(u) ? 282.4809 / x : u === '4' || /KM_*S?_*L/.test(u) ? 100 / x : x;
}

class Anzeige {
    /** onChange: neue Werte; onPress: BC-Taste kurz gedrueckt */
    constructor(signals, log, onChange, onPress) {
        this.signals = signals; this.log = log; this.v = { schnitt: null, tempo: null, km: null, min: null, weite: null, tank: null }; this.onChange = onChange; this.onPress = onPress;
        this.down = null; this.seen = false; this.presses = 0;
        this.live = new Live(signals, log, ['tyres', 'temps', 'outside']); this.live.on(() => onChange());
    }
    start() {
        this.live.start();
        const put = (o) => { let c = false; Object.keys(o).forEach((k) => { if (this.v[k] !== o[k]) { this.v[k] = o[k]; c = true; } }); if (c) this.onChange(); };
        this._watch(KOMBI, {
            statusBordcomputerAverage: (v) => {
                if (!v || typeof v !== 'object') return;
                const c = v.consumptionAverage1BC1, s = v.speedAverage1BC1, mph = /^2$|MPH/i.test(String(v.statusUnitOfMeasurementSpeedBC));
                put({ schnitt: num(c) && c > 0 && c < 4095 ? liters(c * 0.1, v.statusUnitOfMeasurementConsumptionBC) : null, tempo: num(s) && s >= 0 && s < 4095 ? s * 0.1 * (mph ? 1.609344 : 1) : null });
            },
            statusBordcomputerTravelData: (v) => {
                if (!v || typeof v !== 'object') return;
                const h = v.rideDurationHours, m = v.rideDurationMinutes;
                put({ km: num(v.wayPassed) && v.wayPassed >= 0 && v.wayPassed < 65535 ? v.wayPassed : null, min: num(h) && h >= 0 && h < 4095 && num(m) && m >= 0 && m < 60 ? h * 60 + m : null });
            },
            statusRangeTankStatus: (v) => { if (v && typeof v === 'object') put({ weite: num(v.range) && v.range >= 0 && v.range < 4095 ? v.range : null, tank: num(v.fluidLevelFuelTank) && v.fluidLevelFuelTank >= 0 && v.fluidLevelFuelTank < 255 ? v.fluidLevelFuelTank : null }); },
        }, 0);
        this._watch(LIGHT, { IndicatorSteeringColumn: (v) => this._stalk(v && typeof v === 'object' ? v.operationColumnStalks : v) }, 0);
    }
    _watch(i, h, n) {
        Promise.resolve().then(() => this.signals.watch(i, '1', h, this.log)).then((r) => { if (r && r.error) throw new Error(r.error); })
            .catch((e) => { this.log.warn(i + ': ' + (e && e.message || e)); if (n < 10) setTimeout(() => this._watch(i, h, n + 1), 3000 * (n + 1)); });
    }
    /** Kurzer Druck auf BC: Bit geht an und binnen 1,2 s wieder aus. Lang gedrueckt ist BMWs Zuruecksetzen. */
    _stalk(raw) {
        if (!num(raw) || raw < 0 || raw >= 255) return;
        const on = (raw & BC) !== 0, t = process.uptime() * 1000;
        if (!this.seen) { this.seen = true; return; }
        if (on) { if (this.down === null) this.down = t; return; }
        if (this.down !== null && t - this.down <= PRESS_MS) { this.presses++; this.onPress(); }
        this.down = null;
    }
    /** Inhalt einer Seite als Text; aendert er sich nicht, wird nicht neu gezeichnet. */
    rows(page) {
        const v = this.v, l = this.live.v, deg = (x) => (num(x) ? Math.round(x) + '°' : '--'), n0 = (x) => (num(x) ? String(Math.round(x)) : '--');
        if (page === 'reifen') return { title: 'Reifen  °C / bar', four: WHEELS.map((w) => [deg(l.t[w]), dec(l.p[w], 1)]) };
        if (page === 'verbrauch') return { title: 'Verbrauch', two: [[dec(v.schnitt, 1), 'l/100 km'], [n0(v.weite), 'km Reichweite']] };
        if (page === 'fahrt') return { title: 'Fahrt', two: [[dec(v.km, v.km < 1000 ? 1 : 0), 'km'], [num(v.min) ? Math.floor(v.min / 60) + ':' + ('0' + v.min % 60).slice(-2) : '--', 'h  /  ' + n0(v.tempo) + ' km/h']] };
        return { title: 'Motor', two: [[deg(l.oil), 'Öl'], [deg(l.coolant), 'Wasser']] };
    }
    /** Zeichnet eine Seite auf cv (Tacho oder Vorschau) ab x, y mit Massstab k. */
    static draw(cv, r, x, y, k, accent) {
        const T = (s, a, b, size, c, o) => cv.text(s, x + a * k, y + b * k, size * k, c, Object.assign({ literal: true }, o));
        T(r.title, 8, 20, 19, '#aab4c0');
        cv.fillRect(x + 8 * k, y + 28 * k, 324 * k, Math.max(1, 2 * k), accent);
        if (r.four) r.four.forEach((q, i) => { const a = i % 2 ? 180 : 8, b = i < 2 ? 68 : 112; T(q[0], a, b, 34, '#ffffff', { font: 'bold' }); T(q[1], a + 82, b, 25, '#c4ccd6'); });
        else r.two.forEach((q, i) => { const a = i ? 180 : 8; T(q[0], a, 76, 42, '#ffffff', { font: 'bold' }); T(q[1], a, 107, 20, '#c4ccd6'); });
    }
    picture(page, accent) { const cv = new Canvas(BOX.w, BOX.h).clear([0, 0, 0, 0]); Anzeige.draw(cv, this.rows(page), 0, 0, 1, accent); return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.length); }
}
module.exports = { Anzeige, PAGES, BOX };
