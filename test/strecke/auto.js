'use strict';
/**
 * auto.js - ein nachgebildeter 118i fuer Track Day und Stage 1: virtuelle Zeit, Rohwerte wie ueber SOME/IP und eine
 * Diagnoseverbindung (eine Anfrage zugleich). Werte in c.x aendern, c.send() verschickt sie.
 */
const path = require('path'), fs = require('fs'), os = require('os'), Module = require('module');
const R = path.join(__dirname, '..', '..'), G0 = 9.80665;
let now = 1e6, seq = 0; const q = new Map(), T0 = Date.UTC(2026, 5, 1, 10, 0, 0);
Date.now = () => T0 + now; process.uptime = () => now / 1000;
const add = (every) => (fn, ms) => { const id = { n: ++seq, unref() { return this; }, ref() { return this; } }; q.set(id, { at: now + Math.max(1, ms || 0), fn, n: seq, every: every ? Math.max(1, ms) : 0 }); return id; };
global.setTimeout = add(false); global.setInterval = add(true); global.clearTimeout = global.clearInterval = (id) => { q.delete(id); };
const turn = () => new Promise((r) => setImmediate(r));
async function pass(ms) {
    const end = now + ms;
    for (;;) {
        for (let i = 0; i < 4; i++) await turn();
        let best = null;
        q.forEach((j, id) => { if (j.at <= end && (!best || j.at < best.j.at || (j.at === best.j.at && j.n < best.j.n))) best = { id, j }; });
        if (!best) break;
        now = Math.max(now, best.j.at);
        if (best.j.every) best.j.at = now + best.j.every; else q.delete(best.id);
        best.j.fn();
    }
    now = end;
    for (let i = 0; i < 4; i++) await turn();
}
let impl = null; const real = Module._load;
Module._load = function (m, parent, main) {
    if (m === './kit/mgu') return { run: (i) => { impl = i; } };
    if (m.indexOf('./kit/') === 0) return real(path.join(R, 'kit', 'runtime', m.slice(6)), parent, main);
    return real(m, parent, main);
};
/** o: settings, dir, unit { press, temp } (Rohwerte), noTpms, bias (g), lateIface: { Name: Zahl der Fehlversuche }, dme(sid, d) */
function auto(app, o) {
    o = o || {}; impl = null; require(path.join(R, 'apps', app, 'main.js')); const use = auto[app] = impl || auto[app];
    const h = {}, late = Object.assign({}, o.late), ch = [];
    const c = { h, o, sent: [], calls: 0, polls: 0, dir: o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'str-')), vals: Object.assign({}, o.settings), log: [], x: { rpm: 0, speed: 0, gLong: 0, gLat: 0, oil: 20, coolant: 20, torque: 0, gear: 0, fuel: 40, outside: 15, p: null, t: null, soll: null } };
    const man = JSON.parse(fs.readFileSync(path.join(R, 'apps', app, 'app.json'), 'utf8')); man.settings.forEach((s) => { if (!(s.key in c.vals)) c.vals[s.key] = s.default; });
    const four = (pre, v, f) => { const r = {}; ['FL', 'FR', 'RL', 'RR'].forEach((w) => { r[pre + w + 'H'] = v && typeof v[w] === 'number' ? Math.round(f(v[w])) : 65535; }); return r; };
    const u = o.unit || { press: 1, temp: 1 }, P = { 1: (b) => b * 10, 2: (b) => b * 1000, 3: (b) => b * 145.038 }[u.press || 1], T = u.temp === 2 ? (x) => x * 9 / 5 + 32 + 40 : (x) => x + 40, b = o.bias || 0;
    const raw = {
        statusEngineSpeed2: () => ({ actualValueRPMEngineCrankshaft: Math.round(c.x.rpm * 4) }), statusCarSpeed2: () => ({ speedVehicleCentreOfGravity: Math.round(c.x.speed / 0.015625) }),
        statusEngineTemperature: () => ({ temperatureEngineDrive: Math.round(c.x.coolant + 48), temperatureEngineOilDrive: Math.round(c.x.oil + 48) }),
        statusLongitudinalAccelerationMassCenter: () => ({ longitudinalAccelerationCentreOfGravity: Math.round(((c.x.gLong + b) * G0 + 65) / 0.002) }), statusLateralAccelerationMassCenter: () => ({ lateralAccelerationCentreOfGravity: Math.round(((c.x.gLat + b) * G0 + 65) / 0.002) }),
        statusActualValueTorque2: () => ({ actualValueTorqueCrankshaft: Math.round((c.x.torque + 1023.5) * 2) }), statusGearboxDrive: () => ({ statusActualGearDrive: 'G' + c.x.gear }),
        statusRangeTankStatus: () => ({ fluidLevelFuelTank: Math.round(c.x.fuel) }), ExteriorTemperature: () => ({ temperatureExterior: Math.round((c.x.outside + 40) * 2) }),
        statusNewCurrentUnitsStatusExt: () => ({ unitOfMeasurementAirPressure: u.press, unitOfMeasurementTemperature: u.temp }),
        statusTyrePressure: () => four('actualValuePressureTyre', c.x.p, P), statusTyreTemperature: () => four('actualValueTemperatureTyre', c.x.t, T), statusTargetTyrePressure: () => four('targetPressureTyre', c.x.soll, P),
    };
    c.send = (...keys) => (keys.length ? keys : Object.keys(raw)).forEach((k) => { if (h[k]) h[k](raw[k]()); });
    let resp = null, busyTill = 0;
    const signals = {
        async watch(i, n, f) {
            const s = i.split('.').pop(); if (!man.signals[i]) throw new Error('nicht im Manifest: ' + i);
            Object.keys(f).forEach((k) => { if (!man.signals[i][k]) throw new Error('nicht im Manifest: ' + k); });
            if (late[s] > 0) { late[s]--; return { error: 'Dienst fehlt' }; }
            if (s === 'TPMS' && o.noTpms) return { error: 'fehlt' };
            Object.assign(h, f); return { proxy: { async getValue(k) { c.polls++; await turn(); return raw[k](); } } };
        },
        async proxy() { return {}; }, async on(p, n, fn) { resp = fn; }, async onAvailable(p, fn) { fn(true); },
        async call(p, n, r) {
            const d = Array.from(r.udsData), sid = r.serviceID; await new Promise((x) => setTimeout(x, 3));
            if (now < busyTill) return 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED';
            const rtt = o.rtt || 110; busyTill = now + rtt; c.sent.push({ t: now, to: r.targetAddress, sid, d });
            const a = o.dme ? o.dme(sid, d, c) : [0x7F, sid, 0x31];
            if (a) setTimeout(() => resp({ errorCode: 'NO_ERROR', udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, r.targetAddress, 0, 0].concat(a)) }), rtt - 10);
            return 'NO_ERROR';
        },
    };
    const w = (l) => (s) => { c.log.push(l + s); if (process.env.V) console.log((now / 1000 - 1000).toFixed(1) + ' ' + l + s); };
    c.settings = { get: (k) => c.vals[k], set: (k, v) => { c.vals[k] = v; ch.forEach((f) => f(k, v)); }, onChange: (f) => ch.push(f) };
    c.start = async () => { let r = null; use.background({ settings: c.settings, signals, log: { info: w(''), warn: w('WARN '), error: w('ERR ') }, dataDir: c.dir, spec: man, onPanic: (f) => { c.panic = f; } }).then((x) => { r = x; }); while (!r) await pass(20); c.b = r; await pass(200); return r; };
    c.now = () => now;
    return c;
}
let bad = 0, n = 0;
const ok = (x, m) => { n++; if (!x) bad++; console.log((x ? 'ok   ' : 'FAIL ') + m); };
const done = () => { console.log((n - bad) + ' von ' + n + ' ok'); process.exit(bad ? 1 : 0); };
module.exports = { auto, pass, ok, done, G0 };
