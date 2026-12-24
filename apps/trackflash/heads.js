'use strict';
/**
 * heads.js - der zweite Weg: das Fernlicht direkt an den beiden LED-Scheinwerfern (links 0x43, rechts 0x44) blitzen.
 * Fuer Autos, deren Body-Controller (flasher.js) beim Fahren ablehnt. Nur Fernlicht, keine Nebler.
 *
 *   22 D6DB                          15 Kanaele zu 5 Bytes: PWM %, Strom in mA (2 Bytes), Spannung, Phase
 *   31 01 A54B <Kanal> <PWM %> <s>   einen Kanal stellen; der Scheinwerfer nimmt ihn nach der Zeit (1 s) SELBST zurueck
 *   31 02 A54B, 10 01                sofort zurueckgeben
 *
 * Gestellt wird immer nur der eine Kanal, den das Einrichten als Fernlicht gefunden hat; das Abblendlicht nie. Stirbt
 * die App, leuchtet nach spaetestens 1 s wieder alles wie vom Auto vorgesehen.
 * Die Diagnoseverbindung nimmt nur eine Anfrage zugleich (etwa 200 ms): links und rechts sind deshalb nie ganz gleichzeitig.
 */
const SIDES = [0x43, 0x44], NAMES = { 0x43: 'links', 0x44: 'rechts' };
const READ = [0xD6, 0xDB], ROUTINE = [0xA5, 0x4B];
const N = 15, SECS = 1, REPLY_MS = 800;
const MAX_MS = 10000, FRESH_MS = 700, LOST_MAX = 2;
const hex = (b) => (b || []).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join(' ');

/** Antwort auf 22 D6DB -> [{ pwm, ma }] x 15, oder null. */
function decode(r) {
    if (!r || r.length !== 3 + 5 * N || r[0] !== 0x62 || r[1] !== READ[0] || r[2] !== READ[1]) return null;
    return Array.from({ length: N }, (x, i) => ({ pwm: r[3 + 5 * i], ma: r[4 + 5 * i] * 256 + r[5 + 5 * i] }));
}
const lit = (c) => c.pwm > 0 && c.pwm <= 100 && c.ma > 0;

/** Welcher Kanal ist das Fernlicht? Dunkel in Ruhe, an beim Ziehen, auf beiden Seiten derselbe; bei mehreren der staerkste. */
function pickChannel(rest, pull) {
    let best = null;
    for (let i = 0; i < N; i++) {
        if (!rest.every((s) => !lit(s[i])) || !pull.every((s) => lit(s[i]))) continue;
        const ma = Math.min.apply(null, pull.map((s) => s[i].ma * s[i].pwm));
        if (!best || ma > best.ma) best = { ma, ch: i + 1, pwm: pull.map((s) => Math.max(30, Math.min(100, s[i].pwm))) };
    }
    return best && { ch: best.ch, pwm: best.pwm };
}
/** Brennt alles, was in Ruhe an war (Abblendlicht), noch genauso? */
const sameRest = (rest, now, ch) => rest.every((s, k) => s.every((c, i) => i === ch - 1 || !lit(c) || (lit(now[k][i]) && Math.abs(now[k][i].pwm - c.pwm) <= 15)));

class Heads {
    /** f: der Flasher (Diagnose, Erlaubnis, Zeitbudget, "laeuft gerade"); road: { ch, pwm: [l, r], hold } oder null */
    constructor(f) { this.f = f; this.road = null; this.bad = null; }

    _ask(a, sid, data) { return this.f._ask(a, sid, data, REPLY_MS); }

    /** Beide Seiten lesen: [links, rechts], oder null. */
    async read(label) {
        const out = [];
        for (const a of SIDES) {
            let c = null;
            for (let i = 0; i < 3 && !c; i++) { const r = await this._ask(a, 0x22, READ); c = decode(r); if (r && !c) { this.f.log.info('trackflash: Scheinwerfer ' + NAMES[a] + ': ' + hex(r)); break; } }
            if (!c) return null;
            out.push(c);
        }
        this.f.log.info('trackflash: Scheinwerfer ' + label + ': ' + out.map((s, k) => NAMES[SIDES[k]] + ' ' + s.map((c, i) => (lit(c) ? (i + 1) + '@' + c.pwm + '%/' + c.ma + 'mA' : null)).filter(Boolean).join(' ')).join(', '));
        return out;
    }

    async session(a) { const r = await this._ask(a, 0x10, [0x03]); return r && r[0] === 0x50 ? null : 'Scheinwerfer ' + NAMES[a] + (r ? ' lehnt ab (NRC ' + hex([r[2]]) + ')' : ' antwortet nicht'); }
    /** true, 'NRC xx' oder null (keine Antwort) */
    async set(k, on, road) {
        const w = road || this.road, r = await this._ask(SIDES[k], 0x31, [0x01].concat(ROUTINE, [w.ch, on ? w.pwm[k] : 0, SECS]));
        return r && r[0] === 0x71 ? true : r ? 'NRC ' + hex([r[2]]) : null;
    }
    /** Beide Seiten dem Auto zurueckgeben. true, wenn beide es bestaetigt haben. */
    async release(which) {
        let ok = true;
        // erst beide Lampen, dann beide Sitzungen. War die Zeit schon abgelaufen, lehnt er das Beenden ab: das macht nichts,
        // entscheidend ist die Grundsitzung
        for (const a of which || SIDES) await this._ask(a, 0x31, [0x02].concat(ROUTINE));
        for (const a of which || SIDES) {
            let done = false;
            for (let i = 0; i < 3 && !done; i++) { const r = await this._ask(a, 0x10, [0x01]); done = !!r && r[0] === 0x50; }
            ok = ok && done;
        }
        return ok;
    }

    /** Blitzen. o: { lever, hold, count, alternate }. Ergebnis wie Flasher.run. */
    async run(o) {
        const f = this.f;
        if (f.running) return null;
        const why = f.finding ? f.found : !this.road ? 'Fahrt nicht eingerichtet' : this.bad || f.resting() || f.allowed();
        if (why) { f.last = { n: 0, ms: 0, why }; f.emit('change'); return f.last; }
        f.running = true; f._stop = null; f.emit('change');
        const t0 = f.now(), open = [];
        // versetzt: links an, rechts an, links aus, rechts aus; abwechselnd: eine Seite nach der anderen
        // beim gehaltenen Hebel brennt das Fernlicht schon: mit dem Dunkeln anfangen, sonst passiert erst lange nichts
        const steps = (o.alternate ? [[0, 1], [0, 0], [1, 1], [1, 0]] : [[0, 1], [1, 1], [0, 0], [1, 0]]).map(([k, on]) => [k, o.hold ? 1 - on : on]);
        let n = 0, end = null, lost = 0, i = 0;
        const now = [0, 0];                             // welche Seite gerade an ist: die geht am Ende zuerst aus
        const stop = () => {
            const x = f._stop || f.allowed() || (f.now() - t0 > MAX_MS ? 'H\u00f6chstdauer 10 s' : null);
            if (x || !o.hold) return x;
            const at = o.lever.at(), s = o.lever.state();
            if (at === null || f.now() - at > FRESH_MS) return 'kein Hebelsignal';
            return s === 'latch' ? 'Dauerfernlicht' : s === 'pull' ? null : 'losgelassen';
        };
        try {
            for (;;) {
                if (o.lever) o.lever.read();
                if ((end = stop())) break;
                if (!o.hold && n >= (o.count || 4)) break;
                const [k, on] = steps[i % 4], a = SIDES[k];
                if (open.indexOf(a) < 0) { open.push(a); if ((end = await this.session(a) || stop())) break; }
                const r = await this.set(k, on);
                if (typeof r === 'string') { end = 'Scheinwerfer ' + NAMES[a] + ' lehnt ab (' + r + ')'; f._refused('Scheinwerfer ' + NAMES[a], r); break; }
                if (r === null) { if (++lost >= LOST_MAX) { end = 'Scheinwerfer ' + NAMES[a] + ' antwortet nicht'; break; } } else lost = 0;
                now[k] = on; i++;
                if ((o.hold ? on : !on) && (o.alternate || k === 1)) n++;
            }
        } catch (e) { end = String(e && e.message || e); } finally {
            if (open.length && !(await this.release(open.sort((a, b) => now[SIDES.indexOf(b)] - now[SIDES.indexOf(a)])))) { this.bad = 'Scheinwerfer haben das Ende nicht best\u00e4tigt'; f.log.warn('trackflash: ' + this.bad); }
            const t1 = f.now();
            f.runs = f.runs.filter((r) => r[1] > t1 - 300000).concat([[t0, t1]]);
            f.last = { n, ms: t1 - t0, why: end || 'fertig', echo: 0, seen: [], note: this.bad || 'Fahrt' };
            f.running = false; f.endedAt = t1;
            f.log.info('trackflash: Scheinwerfer: ' + n + ' Blitze in ' + f.last.ms + ' ms, Ende: ' + f.last.why + (this.bad ? ' (' + this.bad + ')' : ''));
            f.emit('change');
        }
        return f.last;
    }
}

/** Gespeichertes pruefen. */
function roadOf(x) {
    const ok = x && x.ch >= 1 && x.ch <= N && x.ch % 1 === 0 && Array.isArray(x.pwm) && x.pwm.length === 2 && x.pwm.every((p) => typeof p === 'number' && p >= 1 && p <= 100);
    return ok ? { ch: x.ch, pwm: x.pwm.map(Math.round), hold: x.hold === true } : null;
}

module.exports = { Heads, decode, pickChannel, sameRest, roadOf, lit, SIDES };
