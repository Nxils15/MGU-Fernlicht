'use strict';
/**
 * coach.js - die Logik des Track-Day-Coach. Nur Rechnen, keine Hardware, keine Uhr (testbar).
 *
 * Die Reifensensoren messen Luftdruck und Lufttemperatur IM Reifen, nicht die Laufflaeche: Sie kommen verspaetet und
 * liegen niedriger als die Laufflaeche. Alle Grenzen sind Richtwerte.
 */
const WHEELS = ['FL', 'FR', 'RL', 'RR'], NAMES = { FL: 'vorne links', FR: 'vorne rechts', RL: 'hinten links', RR: 'hinten rechts' };
const num = (x) => typeof x === 'number' && isFinite(x);
const T_WARM = 45, T_HOT = 95, T_CRIT = 110;     // Luft im Reifen
const OIL_COLD = 80, COOL_WARN = 112, COOL_CRIT = 118;
const HOT_RISE = 0.3;                            // Ziel warm, wenn nichts eingestellt ist: Soll des Autos + 0,3
const COLD_MIN = 2.0, ATM = 1.013;
const FUEL_LOW = 10;
const LOAD_ON = 0.30, LOAD_OFF = 0.15;
const de = (x, d) => x.toFixed(d === undefined ? 1 : d).replace('.', ',');

/** Kalt einzustellender Druck, damit der Reifen warm bei ziel liegt (Gas: Druck steigt mit der absoluten Temperatur). */
function coldFor(ziel, tHot, tCold) {
    if (!num(ziel) || !num(tHot) || !num(tCold)) return null;
    return (ziel + ATM) * (tCold + 273.15) / (tHot + 273.15) - ATM;
}

/** Ein Stint: beginnt von selbst, wenn schnell gefahren wird, endet beim Ausrollen. */
class Stint {
    constructor() { this.phase = 'wait'; this.load = 0; this.t = null; this.hardS = 0; this.easyS = 0; this.stillS = 0; this.cur = null; this.done = []; this.coolFrom = null; this.manual = false; }

    begin(t, d, manual) {
        this.phase = 'run'; this.manual = !!manual; this.easyS = 0; this.stillS = 0;
        this.cur = { at: t, end: null, ms: 0, oil: null, coolant: null, gLat: 0, vMax: 0, fuel0: num(d.fuel) ? d.fuel : null, fuel1: null, t: {}, p: {} };
    }
    finish(t) {
        if (this.phase !== 'run') return null;
        this.phase = 'cool'; this.coolFrom = t; this.cur.end = t; this.cur.ms = t - this.cur.at; this.hardS = 0;
        const s = this.cur;
        if (s.ms >= 120000 || this.manual) { this.done.unshift(s); this.done = this.done.slice(0, 20); return s; }
        this.phase = 'wait'; this.cur = null; return null;
    }
    /** Einmal pro Sekunde: t (ms), d: { speed, gLat, gLong, oil, coolant, fuel, t: {}, p: {} }. Liefert den Stint, der gerade zu Ende ging. */
    feed(t, d) {
        const dt = this.t === null ? 1 : Math.max(0, Math.min(5, (t - this.t) / 1000)); this.t = t;
        const g = num(d.gLat) && num(d.gLong) && num(d.speed) && d.speed > 30 ? Math.sqrt(d.gLat * d.gLat + d.gLong * d.gLong) : 0;
        this.load += (g - this.load) * Math.min(1, dt / 15);
        const still = !(d.speed > 3);
        if (this.phase !== 'run') {
            this.hardS = this.load > LOAD_ON ? this.hardS + dt : 0;
            if (this.hardS >= 20) this.begin(t - 30000, d, false);
            else if (this.phase === 'cool' && t - this.coolFrom > 900000) { this.phase = 'wait'; this.cur = null; }
            if (this.phase !== 'run') return null;
        }
        const s = this.cur; s.ms = t - s.at;
        ['oil', 'coolant'].forEach((k) => { if (num(d[k])) s[k] = Math.max(s[k] === null ? -99 : s[k], d[k]); });
        if (num(d.gLat)) s.gLat = Math.max(s.gLat, Math.abs(d.gLat));
        if (num(d.speed)) s.vMax = Math.max(s.vMax, d.speed);
        if (num(d.fuel)) { if (s.fuel0 === null) s.fuel0 = d.fuel; s.fuel1 = d.fuel; }
        WHEELS.forEach((w) => { ['t', 'p'].forEach((k) => { const x = d[k] && d[k][w]; if (num(x)) s[k][w] = Math.max(num(s[k][w]) ? s[k][w] : -99, x); }); });
        // (ueber 90 km/h zaehlt nur ein Viertel: eine lange Gerade beendet nichts, die Autobahn nach Hause schon)
        this.easyS = this.load < LOAD_OFF ? this.easyS + dt * (d.speed > 90 ? 0.25 : 1) : 0; this.stillS = still ? this.stillS + dt : 0;
        return this.easyS >= (this.manual ? 240 : 45) || this.stillS >= (this.manual ? 120 : 20) ? this.finish(t) : null;
    }
    /** Liter pro Minute in diesem Stint, sobald es genug zu messen gibt (die Tankanzeige geht in ganzen Litern). */
    burn() { const s = this.cur; if (!s || s.fuel0 === null || s.fuel1 === null || s.ms < 240000) return null; const l = s.fuel0 - s.fuel1; return l >= 2 ? l / (s.ms / 60000) : null; }
}

/** Zieldruck warm je Rad: eingestellt, oder Soll des Autos + 0,3; null, wenn beides fehlt. */
function targets(set, soll) {
    const o = {};
    WHEELS.forEach((w) => { const x = parseFloat(w[0] === 'F' ? set.f : set.r); o[w] = x >= 1.5 && x <= 3.5 ? x : num(soll && soll[w]) ? Math.round((soll[w] + HOT_RISE) * 10) / 10 : null; });
    return o;
}

/** Ein Reifen in Worten: { temp, tempCol, press, pressCol }. diff in bar gegen das Ziel, nur bei warmem Reifen ein Urteil. */
function wheel(t, p, ziel) {
    const o = { temp: '', col: 'dim', press: '', pcol: 'dim', diff: null };
    if (num(t)) { const x = t >= T_CRIT ? ['überhitzt', 'crit'] : t >= T_HOT ? ['zu warm', 'warn'] : t >= T_WARM ? ['warm', 'ok'] : ['kalt', 'cold']; o.temp = x[0]; o.col = x[1]; }
    if (num(p) && num(ziel)) {
        const d = Math.round((p - ziel) * 10) / 10; o.diff = d;
        if (p < 1.6) { o.press = 'sehr wenig Luft'; o.pcol = 'crit'; }
        else if (num(t) && t < T_WARM) { o.press = 'noch kalt'; o.pcol = 'dim'; }
        else if (d >= 0.2) { o.press = de(d) + ' zu viel'; o.pcol = d >= 0.4 ? 'crit' : 'warn'; }
        else if (d <= -0.3) { o.press = de(-d) + ' zu wenig'; o.pcol = 'warn'; }
        else { o.press = 'passt'; o.pcol = 'ok'; }
    }
    return o;
}

/**
 * Was der Fahrer jetzt tun soll, das Wichtigste zuerst: [{ level: 'stop' | 'warn' | 'info' | 'ok', text, detail }].
 * d: die Fahrdaten; st: der Stint; o: { stintMin, oilMax, ziel }
 */
function advise(d, st, o) {
    const out = [], say = (level, text, detail) => out.push({ level, text, detail: detail || '' });
    const run = st.phase === 'run', oil = d.oil, cool = d.coolant, T = d.t || {}, P = d.p || {};
    const names = (ws) => (ws.length === 4 ? 'alle vier' : ws.map((w) => NAMES[w]).join(', ')), list = (f) => names(WHEELS.filter(f));
    // sofort
    if (WHEELS.some((w) => num(P[w]) && P[w] < 1.6)) say('stop', 'Reifen verliert Luft', list((w) => num(P[w]) && P[w] < 1.6) + ': langsam an die Box.');
    if (num(cool) && cool >= COOL_CRIT) say('stop', 'Motor überhitzt', 'Kühlwasser ' + Math.round(cool) + ' °C: Gas raus, Heizung voll auf, an die Box.');
    if (num(oil) && oil >= o.oilMax + 10) say('stop', 'Öl überhitzt', Math.round(oil) + ' °C: Gas raus, ruhig an die Box.');
    // Abkuehlrunde
    if (num(oil) && oil >= o.oilMax && oil < o.oilMax + 10) say('warn', 'Abkühlrunde fahren', 'Öl ' + Math.round(oil) + ' °C, deine Grenze ist ' + o.oilMax + ' °C.');
    if (num(cool) && cool >= COOL_WARN && cool < COOL_CRIT) say('warn', 'Abkühlrunde fahren', 'Kühlwasser ' + Math.round(cool) + ' °C.');
    if (WHEELS.some((w) => num(T[w]) && T[w] >= T_HOT)) say(WHEELS.some((w) => num(T[w]) && T[w] >= T_CRIT) ? 'stop' : 'warn', 'Reifen zu warm', list((w) => num(T[w]) && T[w] >= T_HOT) + ': Tempo raus, Abkühlrunde.');
    if (run && st.cur && st.cur.ms >= o.stintMin * 60000) say('warn', 'Zeit für die Abkühlrunde', Math.floor(st.cur.ms / 60000) + ' Minuten am Stück, eingestellt sind ' + o.stintMin + '.');
    if (num(d.fuel) && d.fuel <= FUEL_LOW && (run || st.load > LOAD_ON)) say('warn', 'Sprit wird knapp', 'Noch ' + Math.round(d.fuel) + ' l: In schnellen Kurven kann der Motor Luft ziehen.');
    // abkuehlen
    if (st.phase === 'cool') {
        const s = Math.max(0, 120 - Math.floor((st.t - st.coolFrom) / 1000)), still = !(d.speed > 3);
        if (still && num(d.rpm) && d.rpm > 0 && s > 0) say('info', 'Motor noch ' + s + ' s laufen lassen', 'Auf P stellen. Parkbremse erst später anziehen, die Bremsen glühen noch nach.');
        else if (!still) say('info', 'Ausrollen und abkühlen', 'Wenig bremsen, hoher Gang.');
    }
    // aufwaermen
    const temps = WHEELS.map((w) => T[w]).filter(num), cold = temps.length && Math.min.apply(null, temps) < T_WARM;
    if (st.phase !== 'cool' && num(d.rpm) && d.rpm > 0) {
        if (num(oil) && oil < OIL_COLD) say('info', 'Öl noch kalt', Math.round(oil) + ' °C: bis 80 °C unter 3500 U/min bleiben.');
        if (cold) say('info', 'Reifen noch kalt', 'Der kälteste hat ' + Math.round(Math.min.apply(null, temps)) + ' °C: sauber aufwärmen, spät auf Druck.');
    }
    // Druck: erst melden, wenn warm; aendern kann man ihn nur an der Box
    const high = WHEELS.filter((w) => num(P[w]) && num(o.ziel[w]) && num(T[w]) && T[w] >= T_WARM && P[w] - o.ziel[w] >= 0.15);
    if (high.length) { const m = Math.max.apply(null, high.map((w) => P[w] - o.ziel[w])); say(m >= 0.35 ? 'warn' : 'info', 'Reifendruck zu hoch', names(high) + ' bis ' + de(m) + ' bar über Ziel: an der Box ablassen.'); }
    if (st.phase !== 'run' && st.done.length && !(d.speed > 3)) {
        const off = plan(d, st, o.ziel).filter((r) => num(r.now) && r.set !== null && r.now - r.set >= 0.15);
        if (off.length) say('info', 'Jetzt Luft ablassen', off.map((r) => r.name + ' auf ' + de(r.set)).join(', ') + ' bar.');
    }
    if (st.phase === 'wait' && st.done.length && !(d.speed > 3)) {
        const low = WHEELS.filter((w) => num(P[w]) && num(d.soll && d.soll[w]) && d.soll[w] - P[w] >= 0.15);
        if (low.length) say('info', 'Vor der Heimfahrt aufpumpen', list((w) => low.indexOf(w) >= 0) + ' unter dem Solldruck des Autos.');
    }
    const rank = { stop: 0, warn: 1, info: 2 }; out.sort((a, b) => rank[a.level] - rank[b.level]);
    if (!out.length) {
        const known = temps.length > 0 || num(oil);
        if (!known) say('info', 'Warte auf Daten', 'Motor starten und ein Stück fahren.');
        else say('ok', run ? 'Alles gut' : 'Alles bereit', run ? 'Reifen, Öl und Wasser sind im grünen Bereich.' : 'Reifen, Öl und Wasser passen.');
    }
    return out;
}

/** Tabelle "Druck": je Rad jetzt, Hoechstwerte im Stint, Ziel; set: jetzt an der Box einstellen, cold: morgens am kalten Reifen. */
function plan(d, st, ziel) {
    const s = st.phase === 'run' ? st.cur : st.done[0] || null;
    return WHEELS.map((w) => {
        const hotT = s && num(s.t[w]) ? s.t[w] : null, hotP = s && num(s.p[w]) ? s.p[w] : null, amb = num(d.outside) ? d.outside : null;
        let low = false;
        // nie weniger, als kalt COLD_MIN waeren
        const floor = (temp) => (COLD_MIN + ATM) * (temp + 273.15) / ((amb === null ? 20 : amb) + 273.15) - ATM;
        const at = (temp) => {
            if (hotT === null || hotT < T_WARM || !num(temp) || temp > hotT) return null;
            let c = coldFor(ziel[w], hotT, temp); if (c === null) return null;
            if (c < floor(temp)) { c = floor(temp); low = true; }
            return Math.round(c * 10) / 10;
        };
        const cold = at(amb), set = at(d.t && d.t[w]);
        return { w, name: NAMES[w], now: num(d.p && d.p[w]) ? d.p[w] : null, nowT: num(d.t && d.t[w]) ? d.t[w] : null, hotT, hotP, ziel: ziel[w], cold, set, low, soll: num(d.soll && d.soll[w]) ? d.soll[w] : null };
    });
}

module.exports = { Stint, advise, wheel, targets, plan, coldFor, WHEELS, NAMES, T_WARM, T_HOT, T_CRIT, COLD_MIN, de };
