'use strict';
/**
 * burble.js - das Blubbern: wann (Trigger) und wie es klingt (Synthese). Nur Rechnen, keine Hardware (testbar). Node 8.
 *
 * Wann: Unter Last sammelt sich "Ladung" an. Geht der Fahrer bei genug Drehzahl vom Gas, blubbert es, bis die Ladung
 * verbraucht ist, die Drehzahl unten ist oder er wieder Gas gibt. Ohne vorher Gas zu geben (Rollen, Tempomat) bleibt es
 * still. Die Knaller haengen an den Zuendungen (Dreizylinder: 1,5 je Umdrehung), jede zuendet nur zufaellig nach.
 *
 * Wie: jeder Knaller ist ein kurzer Rauschstoss mit einem Schlag darunter; alle laufen durch dieselbe "Abgasanlage"
 * (drei Resonanzen, Tiefpass). Die Hoehen kommen auf beiden Seiten verschieden an: das klingt breit statt aus der Mitte.
 *
 *   const b = new Burble(24000); b.configure({ on, style, level, wide, shift }); b.input({ rpm, throttle, torque, at });
 *   b.render(float32Stereo, frames)     b.test()     b.state() -> { charge, burning, pops, silent }
 */
const FIRES = 1.5;               // Zuendungen je Umdrehung (B38: drei Zylinder, Viertakt)
const STALE_S = 1.5;             // so alte Fahrdaten gelten nicht mehr
const LIFT = 0.04, PRESS = 0.07; // Gaspedal: darunter weg vom Gas, darueber wieder drauf
const RPM_STOP = 1500;

/**
 * p: wie oft eine Zuendung knallt; amp: wie laut; spread: wie verschieden laut; lp: Helligkeit (Hz); len: Laenge (s);
 * bang: Anteil kraeftiger Knaller; rpm: ab dieser Drehzahl
 */
const STYLES = {
    soft: { p: 0.17, amp: 0.34, spread: 0.55, lp: 620, len: 1.1, bang: 0, rpm: 2300 },
    sport: { p: 0.24, amp: 0.5, spread: 0.7, lp: 950, len: 1.5, bang: 0.05, rpm: 2100 },
    rally: { p: 0.30, amp: 0.62, spread: 0.9, lp: 1600, len: 1.9, bang: 0.16, rpm: 1900 },
};
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

class Biquad {
    constructor() { this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; this.z1 = this.z2 = 0; }
    set(type, f, q, sr) {
        const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
        if (type === 'bp') { this.b0 = al / a0; this.b1 = 0; this.b2 = -al / a0; }
        else if (type === 'lp') { this.b0 = (1 - c) / 2 / a0; this.b1 = (1 - c) / a0; this.b2 = this.b0; }
        else { this.b0 = (1 + c) / 2 / a0; this.b1 = -(1 + c) / a0; this.b2 = this.b0; }
        this.a1 = -2 * c / a0; this.a2 = (1 - al) / a0;
        return this;
    }
    run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
}

class Burble {
    constructor(sr, seed) {
        this.sr = sr; this.seed = seed || 22222;
        this.cfg = { on: true, style: 'soft', level: 50, wide: true, shift: false };
        this.t = 0;                                     // gerechnete Zeit (s)
        this.in = { rpm: 0, throttle: null, torque: null }; this.inAt = -1e9;
        this.rpm = 0; this.charge = 0; this.lifted = true; this.burn = null; this.phase = 0; this.rpmWas = []; this.hot = 0;
        this.voices = []; this.pops = 0; this.testAt = null; this.quiet = 1e9; this.gain = 0; this.tick = 0;
        this.tone = [new Biquad().set('bp', 88, 1.6, sr), new Biquad().set('bp', 175, 2.2, sr), new Biquad().set('bp', 360, 1.8, sr)];
        this.hp = new Biquad().set('hp', 45, 0.7, sr); this.lp = new Biquad(); this.lp2 = new Biquad(); this.split = new Biquad().set('hp', 220, 0.7, sr);
        this.delay = new Float32Array(512); this.dp = 0; this.dL = Math.round(sr * 0.0067); this.dR = Math.round(sr * 0.0113);
        this._style();
    }

    rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
    _style() { this.s = STYLES[this.cfg.style] || STYLES.soft; this.lp.set('lp', this.s.lp, 0.6, this.sr); this.lp2.set('lp', this.s.lp * 1.7, 0.7, this.sr); }

    configure(c) {
        if (!c || typeof c !== 'object') return;
        if (typeof c.on === 'boolean') this.cfg.on = c.on;
        if (typeof c.wide === 'boolean') this.cfg.wide = c.wide;
        if (typeof c.shift === 'boolean') this.cfg.shift = c.shift;
        if (isFinite(c.level) && c.level !== null) this.cfg.level = clamp(+c.level, 0, 100);
        if (Object.prototype.hasOwnProperty.call(STYLES, c.style) && c.style !== this.cfg.style) { this.cfg.style = c.style; this._style(); }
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
    test() { this.testAt = this.t; this.burn = null; this.charge = 0; this.lifted = false; this.rpmWas = []; }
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

    /** 200 Mal pro Sekunde: Ladung, Loslassen, Ende. */
    _control(dt) {
        let i = this.in;
        if (this.testAt !== null) {
            const x = this.t - this.testAt;             // Probe: 1 s Gas bis 4200, dann loslassen
            if (x > 4) { this.testAt = null; this.inAt = -1e9; this.burn = null; this.charge = 0; return; }
            i = x < 1 ? { rpm: 2200 + 2000 * x, throttle: 0.8, torque: null } : { rpm: Math.max(1200, 4200 - 900 * (x - 1)), throttle: 0, torque: null };
        } else if (this.stale || !this.cfg.on) { this.burn = null; this.charge = 0; this.rpm = 0; return; }
        const s = this.s, l = this._load(i);
        this.rpm += (i.rpm - this.rpm) * Math.min(1, dt / 0.03);
        const r = this.rpm, high = clamp((r - 1800) / 3200, 0, 1);
        if (l.gas > 0.15 && r > 1700) this.charge = Math.min(1, this.charge + dt * (0.35 + 1.1 * l.gas) * (0.5 + high));
        else if (!this.burn) this.charge = Math.max(0, this.charge - dt * 0.35);
        // Schalten unter Last: die Drehzahl faellt schnell, das Gas bleibt
        if (this.cfg.shift) {
            this.rpmWas.push(i.rpm); if (this.rpmWas.length > 50) this.rpmWas.shift();
            if (l.gas > 0.45 && this.rpmWas[0] - i.rpm > 550 && this.rpmWas[0] > 3000 && this.t - this.hot > 1.2) { this.hot = this.t; this._pop(0.8, 0.3); this._pop(0.5, 0.2, 0.05); }
        }
        if (l.off && !this.lifted) {
            this.lifted = true;
            if (this.charge > 0.18 && r > s.rpm) this.burn = { from: this.t + 0.09 + 0.06 * this.rand(), len: s.len * (0.45 + 0.8 * this.charge), power: 0.45 + 0.55 * this.charge, cluster: 0 };
        } else if (l.on) { this.lifted = false; this.burn = null; }
        const b = this.burn;
        if (b && (r < RPM_STOP || this.t > b.from + b.len)) { this.burn = null; this.charge = 0; }
    }

    _pop(power, bang, wait) {
        const s = this.s, big = this.rand() < bang, v = (1 - s.spread) + s.spread * this.rand() * this.rand() * 2;
        if (this.voices.length > 10) return;
        this.voices.push({ at: Math.round((wait || 0) * this.sr), n: 0, a: power * Math.min(1.15, v) * (big ? 1.7 : 1), nt: this.sr * (big ? 0.011 : 0.0035 + 0.005 * this.rand()),
            tt: this.sr * (big ? 0.045 : 0.018 + 0.016 * this.rand()), f: (big ? 78 : 95 + 70 * this.rand()) / this.sr, ph: 0, end: this.sr * 0.2, last: 0 });
        this.pops++;
    }

    /** Eine Zuendung: knallt sie nach? Blubbern kommt in kleinen Gruppen, nicht gleichmaessig. */
    _fire() {
        const b = this.burn, s = this.s;
        if (!b || this.t < b.from) return;
        const x = (this.t - b.from) / b.len, fade = 1 - x * x;
        // bei hoher Drehzahl kommen mehr Zuendungen: auf etwa gleich viele Knaller je Sekunde bringen
        const p = s.p * fade * clamp(55 / (this.rpm / 60 * FIRES), 0.4, 1.4) * (b.cluster > 0 ? 2.6 : 0.75);
        if (b.cluster > 0) b.cluster--;
        if (this.rand() < p) { this._pop(b.power * (0.55 + 0.45 * fade), s.bang * fade); if (this.rand() < 0.45) b.cluster = 2 + Math.floor(this.rand() * 4); }
    }

    render(out, frames) {
        const sr = this.sr, step = Math.round(sr / 200), dt = 1 / sr;
        const lvl = this.cfg.on || this.testing ? Math.pow(this.cfg.level / 100, 1.3) * 1.5 : 0, wide = this.cfg.wide ? 0.75 : 0, amp = this.s.amp;
        for (let k = 0; k < frames; k++) {
            // still: nur die Steuerung rechnen (das ist fast immer so)
            if (!this.burn && !this.voices.length && this.quiet >= 0.5) {
                const n = Math.min(frames - k, step - this.tick);
                out.fill(0, 2 * k, 2 * (k + n)); this.t += n * dt; this.tick += n; this.gain = lvl; k += n - 1;
                if (this.tick >= step) { this.tick = 0; this._control(step / sr); }
                continue;
            }
            if (++this.tick >= step) { this.tick = 0; this._control(step / sr); }
            this.t += dt;
            if (this.burn) { this.phase += this.rpm / 60 * FIRES * dt; if (this.phase >= 1) { this.phase -= 1; this._fire(); } }
            this.gain += (lvl - this.gain) * 0.002;
            let y = 0;
            if (this.voices.length || this.quiet < 0.5) {
                let x = 0, d = 0;
                for (let j = this.voices.length - 1; j >= 0; j--) {
                    const v = this.voices[j];
                    if (v.at > 0) { v.at--; continue; }
                    const e = Math.exp(-v.n / v.nt), g = Math.exp(-v.n / v.tt), on = Math.min(1, v.n / (sr * 0.0006));
                    v.ph += v.f * (1 + 1.2 * e);
                    const noise = (this.rand() * 2 - 1) * e;
                    x += v.a * on * (noise + 0.55 * Math.sin(2 * Math.PI * v.ph) * g);
                    d += v.a * on * noise;
                    if (++v.n > v.end) this.voices.splice(j, 1);
                }
                y = 1.5 * this.tone[0].run(x) + 1.7 * this.tone[1].run(x) + 1.3 * this.tone[2].run(x) + 0.22 * d;
                y = this.hp.run(this.lp2.run(this.lp.run(y))) * amp;
                this.quiet = this.voices.length || Math.abs(y) > 1e-4 ? 0 : this.quiet + dt;
            }
            const h = this.split.run(y), low = y - h, dl = this.delay, n = dl.length;
            dl[this.dp] = h;
            let L = y, R = y;
            if (wide) {
                // Hoehen: links und rechts verschieden verspaetet und gegensinnig dazu; die Tiefen bleiben gleich
                const a = dl[(this.dp - this.dL + n) % n], b = dl[(this.dp - this.dR + n) % n];
                L = low + h * (1 - wide * 0.5) + a * wide * 0.7; R = low + h * (1 - wide * 0.5) - b * wide * 0.7;
            }
            this.dp = (this.dp + 1) % n;
            const g = this.gain;
            out[2 * k] = Math.tanh(L * g * 1.2) * 0.8; out[2 * k + 1] = Math.tanh(R * g * 1.2) * 0.8;
        }
    }
}

module.exports = { Burble, STYLES, FIRES };
