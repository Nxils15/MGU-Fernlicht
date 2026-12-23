'use strict';
/**
 * stalk.js - was der Fernlichthebel gerade macht. Keine Hardware, keine Uhr: alles kommt von aussen (testbar).
 *
 *   'rest'   Ruhe
 *   'pull'   Lichthupe gezogen (nur eingelernt)
 *   'latch'  Fernlicht an, aber nicht durch Ziehen (nur eingelernt; auch jeder unbekannte Wert)
 *   'on'     Fernlicht an, wodurch ist offen (nicht eingelernt)
 *   null     kein Signal
 *
 * Vehicle2.statusLightStatus.statusMainBeam_headlightFlasher ist bei Lichthupe UND Dauerfernlicht an, trennt also
 * nicht. Welches Feld auf DIESEM Auto trennt, wird eingelernt (Learn): alle Lichtfelder werden mitgeschrieben,
 * waehrend der Fahrer loslaesst, zieht und nach vorn drueckt. Gewaehlt wird ein Feld, dessen Wert beim Ziehen weder
 * in Ruhe noch IRGENDWANN beim Dauerfernlicht vorkommt.
 */
const BEAM = 'Vehicle2.statusLightStatus.statusMainBeam_headlightFlasher';
const MAIN = 'Light.LampExterior2.controlFunctionMainBeam';

const beamOf = (v) => (v === 'EIN' || v === 1 || v === true ? true : v === 'AUS' || v === 0 || v === false ? false : null);
const mainOf = (v) => (v === 'OFF_MAB' || v === 1 ? false : /^ON_MAB/.test(String(v)) || [2, 5, 6, 7].indexOf(v) >= 0 ? true : null);

/** Ein Struct flach: { 'prefix.feld': einfacher Wert }. */
function flatten(prefix, v, out, depth) {
    const o = out || {}, d = depth || 0;
    if (v === null || v === undefined || Buffer.isBuffer(v)) return o;
    if (typeof v !== 'object') { o[prefix] = v; return o; }
    if (d < 4) Object.keys(v).forEach((k) => flatten(prefix + '.' + k, v[k], o, d + 1));
    return o;
}

const FULL = [
    { id: 'rest', ms: 4000, text: 'Hebel LOSLASSEN' },
    { id: 'pull', ms: 6000, text: 'Hebel ZIEHEN und HALTEN' },
    { id: 'rest2', ms: 4000, text: 'Hebel LOSLASSEN' },
    { id: 'latch', ms: 6000, text: 'Hebel nach VORN: Dauerfernlicht AN' },
    { id: 'back', ms: 5000, text: 'Dauerfernlicht wieder AUS' },
];
// nur das Ziehen noch einmal, bei anderem Licht (am Tag, Tagfahrlicht): das Auto kann es dann anders melden
const DAY = [
    { id: 'rest', ms: 4000, text: 'Hebel LOSLASSEN' },
    { id: 'pull', ms: 6000, text: 'Hebel ZIEHEN und HALTEN' },
    { id: 'rest2', ms: 4000, text: 'Hebel LOSLASSEN' },
];
const SETTLE_MS = 2500;         // so lange hat der Fahrer Zeit, der Ansage zu folgen

class Learn {
    /** values: die Werte beim Start; pick: das schon Gelernte (dann nur DAY: ein weiterer Zieh-Wert dafuer). */
    constructor(t, values, pick) {
        this.phases = pick ? DAY : FULL; this.pick = pick || null;
        this.step = 0; this.stepAt = t; this.done = false; this.result = null;
        this.now = Object.assign({}, values);
        this.seen = {};
        this.phases.forEach((p) => { this.seen[p.id] = { all: {}, steady: {} }; });
        this._note(t);
    }

    get phase() { return this.phases[this.step]; }
    left(t) { return Math.max(0, this.phase.ms - (t - this.stepAt)); }
    settled(t) { return t - this.stepAt >= SETTLE_MS; }

    _note(t) {
        const s = this.seen[this.phase.id], add = (m) => Object.keys(this.now).forEach((k) => {
            const j = JSON.stringify(this.now[k]), l = m[k] = m[k] || [];
            if (l.length < 12 && l.indexOf(j) < 0) l.push(j);
        });
        add(s.all);
        if (this.settled(t)) add(s.steady);
    }

    values(v, t) { if (!this.done) { Object.assign(this.now, v); this._note(t); } }

    /** Regelmaessig aufrufen; true, wenn gerade fertig geworden. */
    tick(t) {
        if (this.done) return false;
        this._note(t);
        if (this.left(t) > 0) return false;
        if (this.step < this.phases.length - 1) { this.step++; this.stepAt = t; this._note(t); return false; }
        this.done = true;
        this.result = this.pick ? this._judgeDay() : this._judge();
        return true;
    }

    /** Die Ruhewerte aus beiden Ruhephasen: ein Signal, das nur Aenderungen meldet, ist vor dem ersten Ziehen unbekannt. */
    _rest(k) { return (this.seen.rest.steady[k] || []).concat(this.seen.rest2.steady[k] || []); }

    /** Felder, die beim Ziehen EINEN festen Wert haben, der in Ruhe nie vorkommt. */
    _changed() {
        const pu = this.seen.pull.steady;
        return Object.keys(pu).sort().filter((k) => pu[k].length === 1 && this._rest(k).length && this._rest(k).indexOf(pu[k][0]) < 0);
    }

    _judge() {
        const pu = this.seen.pull.steady, la = this.seen.latch, changed = this._changed();
        const table = Object.keys(pu).sort().map((k) => ({ key: k, rest: this._rest(k), pull: pu[k], latch: la.steady[k] || [] }))
            .filter((r) => r.rest.length < 8 && r.pull.concat(r.latch).some((x) => r.rest.indexOf(x) < 0));
        if (!changed.length) return { ok: false, why: 'pull', table };
        // (nur an Feldern, die auch auf das Ziehen reagieren: ein Zaehler aendert sich immer)
        const latchSeen = changed.some((k) => (la.steady[k] || []).some((x) => this._rest(k).indexOf(x) < 0));
        if (!latchSeen) return { ok: false, why: 'latch', table };
        // auch nicht kurz auf dem Weg zum Dauerfernlicht (la.all, nicht nur der feste Wert)
        const found = changed.filter((k) => la.all[k] && la.all[k].indexOf(pu[k][0]) < 0);
        if (!found.length) return { ok: false, why: 'same', table };
        // ein Feld, das den Hebel im Namen hat, vor dem Lampenzustand
        found.sort((a, b) => (/flash|hup/i.test(b) ? 1 : 0) - (/flash|hup/i.test(a) ? 1 : 0) || (a < b ? -1 : 1));
        const key = found[0];
        return { ok: true, table, pick: { key, pulls: [pu[key][0]], latch: la.all[key].slice(),
            // geht das Fernlichtsignal beim Ziehen mit an? Dann muss es das im Betrieb auch (siehe Stalk.state)
            beam: (pu[BEAM] || []).some((x) => beamOf(JSON.parse(x)) === true) } };
    }

    _judgeDay() {
        const k = this.pick.key, v = this.seen.pull.steady[k], table = [{ key: k, rest: this._rest(k), pull: v || [], latch: this.pick.latch }];
        if (!v || v.length !== 1 || this._rest(k).indexOf(v[0]) >= 0) return { ok: false, why: 'pull', table, day: true };
        if (this.pick.latch.indexOf(v[0]) >= 0) return { ok: false, why: 'day', table, day: true };
        const pulls = this.pick.pulls.indexOf(v[0]) >= 0 ? this.pick.pulls : this.pick.pulls.concat([v[0]]);
        const beam = this.pick.beam && (this.seen.pull.steady[BEAM] || []).some((x) => beamOf(JSON.parse(x)) === true);
        return { ok: true, day: true, table, pick: Object.assign({}, this.pick, { pulls, beam }) };
    }
}

/** Gespeichertes Gelerntes pruefen; null, wenn es nicht passt (auch das Format von 0.1.0). */
function pickOf(x) {
    const list = (l) => Array.isArray(l) && l.every((s) => typeof s === 'string');
    return x && typeof x.key === 'string' && list(x.pulls) && x.pulls.length && list(x.latch) ? x : null;
}

/** Der Hebel aus den Rohwerten; pick: das Eingelernte (oder null). */
class Stalk {
    constructor(pick) { this.pick = pick || null; this.values = {}; this.seen = false; this.lastRead = null; }

    /** read: wann eine Abfrage gestellt wurde, die diese Werte brachte (nicht gesetzt: eine Meldung von selbst). */
    update(v, read) {
        Object.keys(v).forEach((k) => { this.values[k] = v[k]; });
        if (beamOf(this.values[BEAM]) === true) this.seen = true;
        if (read !== undefined) this.lastRead = read;
    }

    /** Fernlicht an, egal wodurch. Das zweite Signal zaehlt nur, solange das erste noch nie an war (#347). */
    beam() {
        const a = beamOf(this.values[BEAM]), b = mainOf(this.values[MAIN]);
        return a !== null && (this.seen || b === null || (this.pick && this.pick.beam)) ? a : b;
    }

    state() {
        const b = this.beam();
        if (!this.pick) return b === null ? null : b ? 'on' : 'rest';
        const v = this.values[this.pick.key];
        // sind sich beide Signale uneinig (eine Meldung verpasst), gilt: nicht gezogen
        if (v !== undefined && this.pick.pulls.indexOf(JSON.stringify(v)) >= 0 && !(this.pick.beam && b === false)) return 'pull';
        return b === null ? null : b ? 'latch' : 'rest';
    }
}

/**
 * Wann geblitzt wird. feed(state, t) -> 'start' | 'salvo' | null.
 *   hold     ziehen: sofort (nur eingelernt; nur aus der Ruhe heraus)
 *   taphold  kurz antippen, dann innerhalb von 1 s ziehen und halten (braucht kein Einlernen)
 *   tap      kurz antippen: eine feste Salve nach dem Loslassen (braucht kein Einlernen)
 */
const TAP_MS = 600, AGAIN_MS = 1000, REST_MS = 150;
// die Signale eines Zugs kommen nacheinander an: "Fernlicht an" bis zu so lange vor "gezogen"
const JOIN_MS = 300;
class Trigger {
    constructor(mode) { this.mode = mode; this.reset(); }
    reset(t) { this.last = null; this.since = t || 0; this.tapAt = null; this.clean = false; this.again = false; this.pulled = false; }

    feed(state, t) {
        if (state === null) { this.reset(t); return null; }
        const was = this.last, wasMs = t - this.since;
        if (state === was) return null;
        this.last = state;
        if (state === 'rest') {
            // losgelassen: kurz genug und aus der Ruhe gezogen = ein Antippen
            const tap = was !== null && this.clean && this.pulled && wasMs <= TAP_MS;
            this.since = t; this.clean = false; this.pulled = false; this.tapAt = tap ? t : null;
            return this.mode === 'tap' && tap ? 'salvo' : null;
        }
        if (was === 'rest' || was === null) {
            // since: ab hier an, egal wie das Signal danach noch wechselt
            this.clean = was === 'rest' && wasMs >= REST_MS;
            this.again = this.tapAt !== null && t - this.tapAt <= AGAIN_MS;
            this.tapAt = null; this.since = t; this.pulled = false;
        }
        if (state === 'latch' || this.pulled) return null;
        this.pulled = true;
        if (!this.clean || t - this.since > JOIN_MS) { this.clean = false; return null; }
        if (this.mode === 'hold') return state === 'pull' ? 'start' : null;
        return this.mode === 'taphold' && this.again ? 'start' : null;
    }
}

module.exports = { Stalk, Learn, Trigger, pickOf, flatten, beamOf, mainOf, FULL, DAY, SETTLE_MS, BEAM, MAIN, TAP_MS, AGAIN_MS };
