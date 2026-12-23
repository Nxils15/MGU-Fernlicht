'use strict';
/**
 * burble.js - das Blubbern: wann (Trigger) und welcher Schlag. Nur Rechnen, keine Hardware (testbar). Node 8.
 *
 * Wann: Unter Last sammelt sich "Ladung" an. Geht der Fahrer bei genug Drehzahl vom Gas, blubbert es, bis die Ladung
 * verbraucht ist, die Drehzahl unten ist oder er wieder Gas gibt. Ohne vorher Gas zu geben (Rollen, Tempomat) bleibt es
 * still. Faellt die Drehzahl bei Vollgas ploetzlich (Hochschalten), knallt es einmal.
 *
 * Wie: jeder Schlag ist eine echte Aufnahme aus der Klangbank (bank.s16, gebaut von klang/bank.py). Sie kommen in Ketten
 * mit Pausen, im Takt der Zuendungen eines Sechszylinders, jeder in Lautstaerke und Tonhoehe etwas anders.
 *
 *   const b = new Burble(24000); b.configure({ on, style, level, wide, shift }); b.input({ rpm, throttle, torque });
 *   b.render(float32Stereo, frames)     b.test()     b.state() -> { charge, burning, pops, silent }
 */
const fs = require('fs');
const path = require('path');
const FIRES = 3;                 // Zuendungen je Umdrehung (Sechszylinder, Viertakt)
const STALE_S = 1.5;             // so alte Fahrdaten gelten nicht mehr
const LIFT = 0.04, PRESS = 0.07; // Gaspedal: darunter weg vom Gas, darueber wieder drauf
const RPM_STOP = 1500;

/**
 * rate: Ketten je Sekunde am Anfang; run: wie lang eine Kette wird; soft, bang: Anteil dumpfer / schwerer Schlaege;
 * amp: Lautstaerke; spread: wie verschieden laut; len: Dauer (s); rpm: ab dieser Drehzahl; shift: Schaltknall
 */
const STYLES = {
    soft: { rate: 11, run: 0.84, soft: 0.80, bang: 0, amp: 0.80, spread: 0.5, len: 1.7, rpm: 2300, shift: 0.7 },
    sport: { rate: 11, run: 0.82, soft: 0.42, bang: 0.04, amp: 0.92, spread: 0.55, len: 2.1, rpm: 2200, shift: 0.9 },
    rally: { rate: 8, run: 0.72, soft: 0.22, bang: 0.24, amp: 1.05, spread: 0.45, len: 2.4, rpm: 2000, shift: 1.1 },
};
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Einstellung 0..100 -> Verstaerkung: 25 ist etwa ein Drittel von 100. */
const gainOf = (level) => (level <= 0 ? 0 : 1.45 * Math.pow(level / 100, 0.8));
/** Ueber 0,75 weich begrenzen; nie ueber 0,97. */
const limit = (x) => { const a = Math.abs(x); return a <= 0.75 ? x : (x < 0 ? -1 : 1) * (0.75 + 0.22 * Math.tanh((a - 0.75) / 0.22)); };

const BANK = (() => {
    const b = fs.readFileSync(path.join(__dirname, 'bank.s16')), pcm = new Float32Array(b.length >> 1);
    for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(2 * i) / 32768;
    return { pcm, idx: JSON.parse(fs.readFileSync(path.join(__dirname, 'bank.json'), 'utf8')) };
})();

class Burble {
    constructor(sr, seed) {
        this.sr = sr; this.seed = seed || (Date.now() % 100000) + 1;
        this.cfg = { on: true, style: 'soft', level: 75, wide: true, shift: true }; this.s = STYLES.soft;
        this.t = 0;                                     // gerechnete Zeit (s)
        this.in = { rpm: 0, throttle: null, torque: null }; this.inAt = -1e9;
        this.rpm = 0; this.charge = 0; this.lifted = true; this.burn = null; this.phase = 0; this.hist = []; this.shiftAt = -9;
        this.chain = 0; this.wait = 0; this.loud = 0; this.last = {};
        this.voices = []; this.pops = 0; this.testAt = null; this.quiet = 1e9; this.gain = gainOf(75); this.tick = 0;
    }

    rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
    norm() { return Math.sqrt(-2 * Math.log(1 - this.rand())) * Math.cos(2 * Math.PI * this.rand()); }

    configure(c) {
        if (!c || typeof c !== 'object') return;
        if (typeof c.on === 'boolean') this.cfg.on = c.on;
        if (typeof c.wide === 'boolean') this.cfg.wide = c.wide;
        if (typeof c.shift === 'boolean') this.cfg.shift = c.shift;
        if (isFinite(c.level) && c.level !== null) this.cfg.level = clamp(+c.level, 0, 100);
        if (Object.prototype.hasOwnProperty.call(STYLES, c.style)) { this.cfg.style = c.style; this.s = STYLES[c.style]; }
    }

    /** Fahrdaten: rpm, throttle 0..1 (null: unbekannt), torque in Nm (null: unbekannt). */
    input(p) {
        const num = (x, a, b) => (typeof x === 'number' && isFinite(x) ? clamp(x, a, b) : null);
        const rpm = num(p && p.rpm, 0, 9000);
        if (rpm === null) return;
        this.in = { rpm, throttle: num(p.throttle, 0, 1), torque: num(p.torque, -500, 1000) };
        this.inAt = this.t;
    }

    /** Eine kurze Probe, auch im Stand. */
    test() { this.testAt = this.t; this.burn = null; this.charge = 0; this.lifted = false; this.hist = []; }
    get testing() { return this.testAt !== null; }
    get stale() { return this.t - this.inAt > STALE_S; }

    state() { return { charge: Math.round(this.charge * 100) / 100, burning: !!this.burn, pops: this.pops, silent: this.quiet > 0.5 && !this.burn }; }

    /** Gas und Last jetzt: { gas 0..1, off } - off: Fuss weg und der Motor schiebt nicht (Tempomat: Pedal 0, aber Moment). */
    _load(i) {
        const q = i.torque === null ? null : clamp(i.torque / 220, 0, 1);
        const gas = i.throttle !== null ? Math.max(i.throttle, q === null ? 0 : q * 0.8) : q === null ? 0 : q;
        const off = i.throttle !== null ? i.throttle < LIFT && (i.torque === null || i.torque < 12) : i.torque !== null && i.torque < 2;
        const on = i.throttle !== null ? i.throttle > PRESS : i.torque !== null && i.torque > 15;
        return { gas, off, on };
    }

    /** 200 Mal pro Sekunde: Ladung, Loslassen, Schalten, Ende. */
    _control(dt) {
        let i = this.in;
        if (this.testAt !== null) {
            const x = this.t - this.testAt;             // Probe: 1 s Gas bis 4200, dann loslassen
            if (x > 4) { this.testAt = null; this.inAt = -1e9; this.burn = null; this.charge = 0; return; }
            i = x < 1 ? { rpm: 2200 + 2000 * x, throttle: 0.8, torque: null } : { rpm: Math.max(1200, 4200 - 900 * (x - 1)), throttle: 0, torque: null };
        } else if (this.stale || !this.cfg.on) { this.burn = null; this.charge = 0; this.rpm = 0; this.hist = []; return; }
        const s = this.s, l = this._load(i);
        this.rpm += (i.rpm - this.rpm) * Math.min(1, dt / 0.03);
        const r = this.rpm, high = clamp((r - 1800) / 3200, 0, 1);
        if (l.gas > 0.15 && r > 1700) this.charge = Math.min(1, this.charge + dt * (0.35 + 1.1 * l.gas) * (0.5 + high));
        else if (!this.burn) this.charge = Math.max(0, this.charge - dt * 0.35);
        // Hochschalten unter Last: die Drehzahl faellt in 0,15 s deutlich, das Gas bleibt
        this.hist.push(i.rpm); if (this.hist.length > 30) this.hist.shift();
        const top = Math.max.apply(null, this.hist);
        if (this.cfg.shift && l.gas > 0.45 && top > 2800 && top - i.rpm > 300 && this.t - this.shiftAt > 0.8) { this.shiftAt = this.t; this._shift(top, l.gas); }
        if (l.off && !this.lifted) {
            this.lifted = true;
            if (this.charge > 0.18 && r > s.rpm) { this.burn = { from: this.t + 0.05 + 0.05 * this.rand(), len: s.len * (0.45 + 0.7 * this.charge), power: 0.6 + 0.4 * this.charge }; this.chain = 0; this.wait = 0; }
        } else if (l.on) { this.lifted = false; this.burn = null; }
        const b = this.burn;
        if (b && (r < RPM_STOP || this.t > b.from + b.len)) { this.burn = null; this.charge = 0; }
    }

    _play(kind, amp, wait) {
        if (this.voices.length > 14) return;
        const list = BANK.idx[kind]; let k = Math.floor(this.rand() * list.length);
        if (k === this.last[kind]) k = (k + 1) % list.length;
        this.last[kind] = k;
        // breit: jeder Schlag kommt von einer etwas anderen Stelle
        const pan = (this.cfg.wide ? 0.38 : 0) * (2 * this.rand() - 1);
        this.voices.push({ at: Math.round((wait || 0) * this.sr), p: list[k][0], n: list[k][1], x: 0, r: 0.92 + 0.17 * this.rand(), l: amp * (1 - pan), rr: amp * (1 + pan) });
        this.pops++;
    }

    /** Schaltknall: ein schwerer Schlag, davor und danach ein paar trockene. */
    _shift(rpm, load) {
        const a = this.s.shift * (0.75 + 0.25 * load), gap = 2 * 60 / rpm / FIRES;
        if (this.rand() < 0.6) this._play('pop', a * 0.45, 0);
        this._play(this.cfg.style === 'soft' ? 'bang' : 'boom', a, gap); this._play('pop', a * 0.7, gap);
        for (let i = 0, n = 1 + Math.floor(this.rand() * 3); i < n; i++) this._play('pop', a * (0.15 + 0.35 * this.rand()), gap + 0.05 + 0.22 * this.rand());
    }

    /** Jede Zuendung ist eine Gelegenheit: neue Kette, naechster Schlag der Kette oder Stille. */
    _fire() {
        const b = this.burn, s = this.s;
        if (!b || this.t < b.from) return;
        if (this.wait > 0) { this.wait--; return; }
        const x = clamp((this.t - b.from) / b.len, 0, 1), fade = 1 - x * x, f = this.rpm / 60 * FIRES;
        let first = false;
        if (!this.chain) {
            if (this.rand() > s.rate / f * (0.35 + 0.65 * fade) * (x < 0.12 ? 3.5 : 1)) return;
            first = true; this.chain = 1; while (this.chain < 14 && this.rand() < s.run * (0.5 + 0.5 * fade)) this.chain++;
            this.loud = s.amp * b.power * (0.6 + 0.4 * fade) * ((1 - s.spread) + s.spread * Math.min(1.4, Math.exp(0.6 * this.norm() - 0.2)));
        }
        this.chain--;
        const u = this.rand(), kind = first && u < s.bang ? 'bang' : u < s.bang + s.soft ? 'soft' : 'pop';
        this._play(kind, this.loud * (kind === 'bang' ? 1.1 : 1), 0.0025 * this.rand());
        this.loud = Math.min(s.amp * 1.05, this.loud * Math.exp(0.42 * this.norm() - 0.14));
        if (kind === 'bang') this.chain = Math.min(this.chain, 2);
        // Abstand zum naechsten Schlag: 20 bis 90 ms, immer ein Vielfaches des Zuendabstands
        this.wait = Math.round((0.018 + 0.045 * this.rand() * this.rand() + (this.rand() < 0.2 ? 0.04 : 0)) * f);
        if (!this.chain) this.wait = Math.max(this.wait, Math.round((0.035 + 0.09 * this.rand()) * f));
    }

    render(out, frames) {
        const sr = this.sr, step = Math.round(sr / 200), dt = 1 / sr, P = BANK.pcm;
        const lvl = this.cfg.on || this.testing ? gainOf(this.cfg.level) : 0;
        for (let k = 0; k < frames; k++) {
            // still: nur die Steuerung rechnen (das ist fast immer so)
            if (!this.burn && !this.voices.length) {
                const n = Math.min(frames - k, step - this.tick);
                out.fill(0, 2 * k, 2 * (k + n)); this.t += n * dt; this.quiet += n * dt; this.tick += n; this.gain = lvl; k += n - 1;
                if (this.tick >= step) { this.tick = 0; this._control(step / sr); }
                continue;
            }
            if (++this.tick >= step) { this.tick = 0; this._control(step / sr); }
            this.t += dt; this.gain += (lvl - this.gain) * 0.002;
            if (this.burn) { this.phase += this.rpm / 60 * FIRES * dt; if (this.phase >= 1) { this.phase -= 1; this._fire(); } }
            let L = 0, R = 0;
            for (let j = this.voices.length - 1; j >= 0; j--) {
                const v = this.voices[j];
                if (v.at > 0) { v.at--; continue; }
                const i = Math.floor(v.x);
                if (i + 1 >= v.n) { this.voices.splice(j, 1); continue; }
                const y = P[v.p + i] + (P[v.p + i + 1] - P[v.p + i]) * (v.x - i);
                L += v.l * y; R += v.rr * y; v.x += v.r;
            }
            this.quiet = this.voices.length ? 0 : this.quiet + dt;
            out[2 * k] = limit(L * this.gain); out[2 * k + 1] = limit(R * this.gain);
        }
    }
}

module.exports = { Burble, STYLES, FIRES };
