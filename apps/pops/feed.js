'use strict';
/**
 * feed.js - Fahrdaten fuer das Blubbern: Drehzahl, Gaspedal, Motormoment. Nur gelesen.
 *
 * Pedal und Moment meldet nicht jedes Auto gleich. Das Pedal zaehlt erst, wenn es sich einmal deutlich bewegt hat, und
 * seine Ruhelage wird mitgelernt; das Moment ebenso, und nur solange es sich meldet. Fehlt beides, wird die Last aus dem
 * Drehzahlverlauf geschaetzt.
 */
const IF = { rpm: 'de.bmw.infotainment.vehicle.CDS', torque: 'de.bmw.infotainment.drivingexcitement.FES', pedal: 'de.bmw.powertrain.AcceleratorPedal' };
const RETRY_MS = [3000, 5000, 10000, 20000, 60000];
const FRESH_MS = 1500;          // die Drehzahl kommt bei laufendem Motor staendig
const pick = (v, k) => (typeof v === 'number' ? v : v && typeof v[k] === 'number' ? v[k] : null);

class Feed {
    constructor(signals, log, onRpm) {
        this.signals = signals; this.log = log; this.onRpm = onRpm || (() => {});
        this.rpm = null; this.rpmAt = 0; this.torque = null; this.torqueAt = 0; this.lo = 1e9; this.hi = -1e9; this.pedal = null; this.rest = 15; this.moved = false; this.hist = []; this.state = {}; this.logged = {};
    }

    start() {
        this._watch('rpm', { statusEngineSpeed2: (v) => {
            const x = pick(v, 'actualValueRPMEngineCrankshaft'); this._first('rpm', v);
            if (x === null || x < 0 || x >= 65535) return;
            this.rpm = x * 0.25; this.rpmAt = Date.now();
            this.hist.push([this.rpmAt, this.rpm]); while (this.hist.length > 2 && this.rpmAt - this.hist[0][0] > 400) this.hist.shift();
            this.onRpm();
        } });
        this._watch('torque', { statusActualValueTorque2: (v) => {
            const x = pick(v, 'actualValueTorqueCrankshaft'); this._first('torque', v);
            if (x === null || x < 0 || x >= 4095) return;
            const nm = x * 0.5 - 1023.5;
            this.torque = nm; this.torqueAt = Date.now(); this.lo = Math.min(this.lo, nm); this.hi = Math.max(this.hi, nm);
        } });
        this._watch('pedal', { AngleAcceleratorPedal: (v) => {
            const x = pick(v, 'actualValueAngleAcceleratorPedal'); this._first('pedal', v);
            const p = x === null ? null : x * 0.025;
            if (p === null || p < -2 || p > 102) return;
            this.pedal = Math.max(0, p); this.rest = Math.min(this.rest, this.pedal);
            if (this.pedal - this.rest > 10) this.moved = true;
        } });
    }

    /** Beim Hochfahren fehlt ein Dienst manchmal noch: wieder versuchen. */
    _watch(name, handlers, n) {
        n = n || 0; this.state[name] = 'wartet';
        Promise.resolve().then(() => this.signals.watch(IF[name], '1', handlers, this.log)).then((r) => {
            if (r && !r.error) { this.state[name] = 'verbunden'; return; }
            throw new Error(r && r.error || 'keine Antwort');
        }).catch((e) => {
            this.state[name] = String(e && e.message || e).slice(0, 60);
            if (n < 12) setTimeout(() => this._watch(name, handlers, n + 1), RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
        });
    }
    _first(name, v) { if (!this.logged[name]) { this.logged[name] = true; this.log.info('pops: ' + name + ': ' + JSON.stringify(v)); } }

    get fresh() { return this.rpm !== null && Date.now() - this.rpmAt < FRESH_MS; }

    /** Das Moment zaehlt, wenn es sich schon einmal bewegt hat und nicht festhaengt (sonst bliebe es fuer immer still). */
    get nm() { return this.torque !== null && this.hi - this.lo > 30 && Date.now() - this.torqueAt < 10000 ? this.torque : null; }

    /** { rpm, throttle 0..1|null, torque|null } fuer den Dienst; null ohne frische Drehzahl. */
    now() {
        if (!this.fresh) return null;
        let throttle = this.moved ? Math.max(0, Math.min(1, (this.pedal - this.rest) / (100 - this.rest))) : null;
        const torque = this.nm;
        if (throttle === null && torque === null) {
            const a = this.hist[0], b = this.hist[this.hist.length - 1], s = b[0] - a[0] > 150 ? (b[1] - a[1]) / (b[0] - a[0]) * 1000 : 0;
            throttle = s > 200 ? 0.5 : s < -150 ? 0 : 0.05;
        }
        return { rpm: Math.round(this.rpm), throttle: throttle === null ? null : Math.round(throttle * 1000) / 1000, torque };
    }
}
module.exports = { Feed };
