'use strict';
/**
 * live.js - die Fahrdaten beider Apps (Track Day, Stage 1), umgerechnet. Nur gelesen. (Gleiche Datei in beiden Apps.)
 *
 * Umrechnungen wie in idrive7-apps (MIT, cauliflowermossgrape): kit/runtime/car.js, apps/car_vitals/main.js.
 *
 *   const live = new Live(signals, log, ['rpm', 'speed', ...]);  live.start();  live.on((key, t) => ...);
 *   live.v = { rpm, speed (km/h), gLong, gLat (g), oil, coolant (Grad), torque (Nm), gear, pedal (0..100), fuel (l), outside (Grad),
 *              p: { FL, FR, RL, RR } (bar), t: { ... } (Grad), soll: { ... } (bar) }
 *   live.fresh(key, ms)      kam der Wert in den letzten ms?
 */
const G0 = 9.80665, WHEELS = ['FL', 'FR', 'RL', 'RR'];
const num = (x) => typeof x === 'number' && isFinite(x);
const scale = (raw, k, o, bad) => (num(raw) && raw < bad ? raw * k + o : null);
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10 };
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : 0) : GEARS[x] || 0);
// DataPowerTrain2: N = 1, R = 2, P = 3, NP = 4, _1 = 5 ... _9 = 13
const selOf = (x) => { const n = typeof x === 'number' ? x : /^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : 0; return n >= 5 && n <= 13 ? n - 4 : 0; };
// Laufzeit statt Uhrzeit: Die Headunit stellt ihre Uhr nach dem Start noch
const clock = { now: () => process.uptime() * 1000 };
const RETRY_MS = [3000, 5000, 10000, 20000, 60000];
const TPMS = 'de.bmw.infotainment.vehicle.TPMS';

class Live {
    constructor(signals, log, want) {
        this.signals = signals; this.log = log; this.want = want; this.fns = []; this.state = {}; this.at = {}; this.proxies = {};
        this.v = { rpm: null, speed: null, gLong: null, gLat: null, oil: null, coolant: null, torque: null, gear: 0, pedal: null, fuel: null, outside: null, p: {}, t: {}, soll: {} };
        this.unit = { press: null, temp: null, psi: false }; this.zero = { gLong: { z: 0, n: 0 }, gLat: { z: 0, n: 0 } }; this.still = 0; this.raw = {};
    }
    on(fn) { this.fns.push(fn); }
    fresh(key, ms) { return this.at[key] !== undefined && clock.now() - this.at[key] < ms; }

    _put(key, x) {
        if (!num(x)) return;
        const t = clock.now(); this.v[key] = x; this.at[key] = t;
        if (key === 'speed') this.still = x < 0.5 ? this.still || t || 1 : 0;
        this.fns.forEach((f) => f(key, t));
    }
    /** Der Sensor zeigt auch im Stand etwas an: diesen Versatz im Stand lernen und abziehen. */
    _g(key, raw) {
        const a = scale(raw, 0.002, -65, 65535);
        if (a === null) return;
        const g = a / G0, z = this.zero[key];
        if (this.still && clock.now() - this.still > 2000 && Math.abs(g) < 1) { z.n = Math.min(z.n + 1, 50); z.z += (g - z.z) / z.n; }
        this._put(key, g - z.z);
    }
    /** Reifendruck in bar: 0,1 je Schritt in der Einheit, die im Auto eingestellt ist. */
    _bar(raw) {
        const x = num(raw) && raw > 0 && raw < 65532 ? raw * 0.1 : null, u = this.unit.press;
        if (x === null) return null;
        const b = u === 'PSI' ? x / 14.5038 : u === 'KPA' ? x / 100 : u === 'BAR' ? x : x <= 6 ? x : x < 60 ? x / 14.5038 : x / 100;
        if (!u && x > 6 && x < 60) this.unit.psi = true;
        return b >= 0.5 && b <= 6 ? b : null;
    }
    _deg(raw) {
        const x = num(raw) && raw < 65535 ? raw - 40 : null, f = this.unit.temp ? this.unit.temp === 'F' : this.unit.psi;
        const c = x === null ? null : f ? (x - 32) * 5 / 9 : x;
        return c !== null && c >= -40 && c <= 150 ? c : null;
    }
    _tyres(to, pre, o, fn) {
        if (!this.raw[to]) { this.raw[to] = true; this.log.info('live: ' + to + ': ' + JSON.stringify(o)); }
        let any = false;
        WHEELS.forEach((w) => { const x = fn(o && o[pre + w + 'H']); if (x !== null) { this.v[to][w] = x; any = true; } });
        if (any) { const t = clock.now(); this.at[to] = t; this.fns.forEach((f) => f(to, t)); }
    }

    start() {
        const W = {}, add = (i, f, fn) => { (W[i] = W[i] || {})[f] = fn; }, has = (k) => this.want.indexOf(k) >= 0, V = 'de.bmw.infotainment.vehicle.';
        if (has('rpm')) add(V + 'CDS', 'statusEngineSpeed2', (v) => { const r = scale(v && v.actualValueRPMEngineCrankshaft, 0.25, 0, 65535); this._put('rpm', r !== null && r < 400 ? 0 : r); });
        if (has('temps')) add(V + 'CDS', 'statusEngineTemperature', (v) => { this._put('coolant', scale(v && v.temperatureEngineDrive, 1, -48, 255)); this._put('oil', scale(v && v.temperatureEngineOilDrive, 1, -48, 255)); });
        if (has('speed')) add(V + 'Vehicle2', 'statusCarSpeed2', (v) => this._put('speed', scale(v && v.speedVehicleCentreOfGravity, 0.015625, 0, 65535)));
        if (has('gLong')) add(V + 'CDS2', 'statusLongitudinalAccelerationMassCenter', (v) => this._g('gLong', v && v.longitudinalAccelerationCentreOfGravity));
        if (has('gLat')) add(V + 'CDS2', 'statusLateralAccelerationMassCenter', (v) => this._g('gLat', v && v.lateralAccelerationCentreOfGravity));
        if (has('torque')) add('de.bmw.infotainment.drivingexcitement.FES', 'statusActualValueTorque2', (v) => { const q = scale(v && v.actualValueTorqueCrankshaft, 0.5, -1023.5, 4095); this._put('torque', q === null ? null : Math.max(0, q)); });
        // das Pedal zaehlt erst, wenn es sich einmal deutlich bewegt hat: nicht jedes Auto fuellt das Signal
        if (has('pedal')) add('de.bmw.powertrain.AcceleratorPedal', 'AngleAcceleratorPedal', (v) => {
            const p = scale(typeof v === 'number' ? v : v && v.actualValueAngleAcceleratorPedal, 0.025, 0, 4095);
            if (p === null || p > 102) return;
            this.rest = Math.min(this.rest === undefined ? 100 : this.rest, p); if (p - this.rest > 10) this.moved = true;
            if (this.moved) this._put('pedal', p);
        });
        if (has('gear')) {
            add('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', (v) => { const g = gearOf(v && v.statusActualGearDrive); if (g) this._put('gear', g); });
            add('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', (v) => { const g = selOf(v && v.statusGearSelectionDrive); if (g) this._put('gear', g); });
        }
        if (has('outside')) add('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', (v) => this._put('outside', scale(v && v.temperatureExterior, 0.5, -40, 255)));
        if (has('fuel')) add('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', (v) => this._put('fuel', scale(v && v.fluidLevelFuelTank, 1, 0, 255)));
        if (has('tyres')) {
            add(V + 'Vehicle', 'statusNewCurrentUnitsStatusExt', (v) => {
                const p = v && v.unitOfMeasurementAirPressure, t = v && v.unitOfMeasurementTemperature;
                this.unit.press = { 1: 'BAR', 2: 'KPA', 3: 'PSI', BAR: 'BAR', KPA: 'KPA', PSI: 'PSI' }[p] || null; this.unit.temp = { 1: 'C', 2: 'F', C: 'C', F: 'F' }[t] || null;
            });
            add(TPMS, 'statusTyrePressure', (v) => this._tyres('p', 'actualValuePressureTyre', v, (x) => this._bar(x)));
            add(TPMS, 'statusTyreTemperature', (v) => this._tyres('t', 'actualValueTemperatureTyre', v, (x) => this._deg(x)));
            add(TPMS, 'statusTargetTyrePressure', (v) => this._tyres('soll', 'targetPressureTyre', v, (x) => this._bar(x)));
        }
        this.watches = W;
        Object.keys(W).forEach((i) => this._watch(i, 0));
    }
    /** Beim Hochfahren fehlt ein Dienst manchmal noch: wieder versuchen. */
    _watch(i, n) {
        this.state[i] = 'wartet';
        Promise.resolve().then(() => this.signals.watch(i, '1', this.watches[i], this.log)).then((r) => {
            if (!r || r.error) throw new Error(r && r.error || 'keine Antwort');
            this.state[i] = 'verbunden'; this.proxies[i] = r.proxy || null;
        }).catch((e) => { this.state[i] = String(e && e.message || e).slice(0, 50); if (n < 12) setTimeout(() => this._watch(i, n + 1), RETRY_MS[Math.min(n, RETRY_MS.length - 1)]); });
    }
    /** Reifen jetzt abfragen: manche Autos melden sie nicht von selbst. */
    readTyres() {
        const p = this.proxies[TPMS];
        if (!p || !p.getValue) return;
        ['statusTyrePressure', 'statusTyreTemperature', 'statusTargetTyrePressure'].forEach((f) => setImmediate(() => {
            let q; try { q = Promise.resolve(p.getValue(f, 3000)); } catch (e) { return; }
            q.then((v) => { if (v) this.watches[TPMS][f](v); }).catch(() => {});
        }));
    }
}
module.exports = { Live, WHEELS, num, clock };
