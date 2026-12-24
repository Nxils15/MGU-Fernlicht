'use strict';
/**
 * car.js - ein nachgebildeter F40 fuer die Tests: virtuelle Zeit, SOME/IP-Signale, Diagnoseverbindung (eine Anfrage
 * zugleich, etwa 200 ms), BDC mit Zeitschaltung je Lampe. Das Hebelsignal folgt der Lampe, verspaetet.
 *   lag       Verspaetung des Signals (ms)
 *   solid     true: beim Ziehen haelt das Auto das Fernlicht selbst an; Zahl: es faellt nach jedem eigenen Blitz so
 *             lange (ms) ab
 *   same      Ziehen und Dauerfernlicht werden gleich gemeldet
 *   quiet     LampExterior2 meldet sich erst bei der ersten Aenderung
 *   lose      jede wievielte Diagnoseantwort verloren geht;  fog22 / noFog: Nebler gerade nicht / gar nicht
 *   high22    Fernlicht: 'immer' abgelehnt (NRC 22), 'sitzung': bis die Sitzung neu geoeffnet wird, Zahl: bis dahin
 *   stand     'licht' / 'sitzung': der BDC lehnt die Lampen / schon die Sitzung ab, sobald das Auto faehrt
 *   flm       {} : LED-Scheinwerfer (FLM02) mit 15 Kanaelen, 7 Abblendlicht, 8 Fernlicht. fest: beim Ziehen nicht dunkel zu
 *             stellen; folgt: das Hebelsignal folgt ihnen; mit: das Abblendlicht geht mit aus; nein: lehnen ab;
 *             aus: Abblendlicht aus; stumm: antworten ab dann nicht mehr; ch: anderer Kanal
 */
const path = require('path'), fs = require('fs'), os = require('os'), Module = require('module');
const R = path.join(__dirname, '..');
const HIGH = 5, FOG = 8;

/* virtuelle Zeit fuer alles, was danach geladen wird */
const rST = global.setTimeout;
let now = 1e6, seq = 0; const q = new Map();
Date.now = () => now;
global.setTimeout = (fn, ms) => { const id = { n: ++seq, unref() { return this; }, ref() { return this; } }; q.set(id, { at: now + Math.max(1, ms || 0), fn, n: seq }); return id; };
global.setInterval = (fn, ms) => { const id = { n: ++seq, unref() { return this; }, ref() { return this; } }; q.set(id, { at: now + Math.max(1, ms), fn, n: seq, every: Math.max(1, ms) }); return id; };
global.clearTimeout = global.clearInterval = (id) => { q.delete(id); };
const turn = () => new Promise((r) => setImmediate(r));
/** ms virtuelle Zeit vergehen lassen. */
async function pass(ms) {
    const end = now + ms;
    for (;;) {
        for (let i = 0; i < 6; i++) await turn();
        let best = null;
        q.forEach((j, id) => { if (j.at <= end && (!best || j.at < best.j.at || (j.at === best.j.at && j.n < best.j.n))) best = { id, j }; });
        if (!best) break;
        now = Math.max(now, best.j.at);
        if (best.j.every) best.j.at = now + best.j.every; else q.delete(best.id);
        best.j.fn();
    }
    now = end;
    for (let i = 0; i < 6; i++) await turn();
}

let impl = null;
const real = Module._load;
Module._load = function (m, parent, main) {
    if (m === './kit/mgu') return { run: (i) => { impl = i; } };
    if (m.indexOf('./kit/') === 0) return real(path.join(R, 'kit', 'runtime', m.slice(6)), parent, main);
    return real(m, parent, main);
};
require(path.join(R, 'apps', 'trackflash', 'main.js'));

function car(o) {
    o = Object.assign({ lag: 80, solid: true, rtt: 200 }, o);
    const c = { o, lit: [], opens: 0, fresh: false, kmh: 0, sent: [], reads: 0, dir: o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'tf-')), vals: Object.assign({}, o.settings), changes: [], dark: false };
    const hist = [{ t: 0, s: 'rest' }];
    const lever = (t) => { let s = 'rest'; hist.forEach((h) => { if (h.t <= t) s = h.s; }); return s; };
    const own = (t) => c.lit.some((l) => l.fn === HIGH && t >= l.on && t < l.off);
    const drop = (t) => typeof o.solid === 'number' && c.lit.some((l) => l.fn === HIGH && t >= l.off && t < l.off + o.solid);
    /** Brennt das Fernlicht wirklich? */
    c.beam = (t) => own(t) || (lever(t) !== 'rest' && !drop(t));
    /** Scheinwerfer k (0 links, 1 rechts): was seine Diagnose gerade stellt (PWM), oder null: das Auto bestimmt. */
    const F = o.flm, cmd = [[], []]; c.cmd = cmd;
    const forced = (k, t) => { let x = null; cmd[k].forEach((y) => { if (y.t <= t) x = y; }); return x && x.pwm !== null && t < x.t + 1000 ? x.pwm : null; };
    c.head = (k, t) => { const p = forced(k, t), native = lever(t) !== 'rest'; return p === null ? (native ? 75 : 0) : p === 0 && native && F.fest ? 75 : p; };
    c.low = (k, t) => (F.aus ? 0 : F.mit && forced(k, t) === 0 ? 0 : 60);
    c.headBlinks = (k, from, to) => { let m = 0, was = c.head(k, from) > 0; for (let t = from; t < to; t += 5) { const b = c.head(k, t) > 0; if (b && !was) m++; was = b; } return m; };
    const sigAt = (t) => { const x = t - o.lag; if (F && F.folgt && lever(x) === 'rest' && (c.head(0, x) || c.head(1, x))) return 'own'; return c.beam(x) ? (lever(x) === 'rest' ? 'own' : lever(x)) : 'rest'; };
    const V = { rest: ['AUS', 'OFF_MAB'], own: ['EIN', 'ON_MAB_MODE_2'], pull: ['EIN', c.o.day ? 'ON_MAB_MODE_4' : 'ON_MAB_MODE_3'], latch: ['EIN', 'ON_MAB_MODE_1'] };
    const vals = (s) => (o.same && s !== 'rest' ? ['EIN', 'ON_MAB_MODE_1'] : s === 'pull' ? ['EIN', c.o.day ? 'ON_MAB_MODE_4' : 'ON_MAB_MODE_3'] : V[s]);
    let cb = {}, resp = null, avail = null, busyTill = 0, count = 0, last = o.quiet ? 'rest' : null;
    const events = () => { const s = c.dead ? last : sigAt(now); if (s !== last) { last = s; if (cb.light) cb.light({ statusMainBeam_headlightFlasher: vals(s)[0], zaehler: now }); if (cb.ext && !c.mute) cb.ext({ controlFunctionMainBeam: vals(s)[1] }); } };
    setInterval(events, 10);
    const signals = {
        async watch(i, k, h, l, opt) {
            if (h.statusLightStatus) { cb.light = h.statusLightStatus; if (opt && opt.pollMs) throw new Error('kein Dauerabfragen'); }
            if (h.LampExterior2) cb.ext = h.LampExterior2;
            if (h.statusCarSpeed2) cb.speed = h.statusCarSpeed2;
            if (h.VehicleCondition) { const p = cb.cond; cb.cond = (v) => { if (p) p(v); h.VehicleCondition(v); }; }
            return { proxy: { async getValue() { c.reads++; const s = sigAt(now); await new Promise((r) => setTimeout(r, 8)); if (c.dead) throw new Error('weg'); return { statusMainBeam_headlightFlasher: vals(s)[0], zaehler: now }; } } };
        },
        async proxy() { return {}; }, async on(p, n, fn) { resp = fn; },
        async onAvailable(p, fn) { avail = fn; if (!o.late) fn(true); else setTimeout(() => fn(true), o.late); },
        async call(p, n, r) {
            const d = Array.from(r.udsData), sid = r.serviceID, to = r.targetAddress;
            await new Promise((x) => setTimeout(x, 5));
            if (now < busyTill) return 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED';
            busyTill = now + o.rtt - 10; count++;
            c.sent.push({ t: now, to, sid, d });
            if (o.lose && sid === 0x2E && count % o.lose === 0) return 'NO_ERROR';
            let u = [0x7F, sid, 0x31];
            if (sid === 0x22 && d[0] === 0xD5 && to === 0x40) u = o.bdc || [0x62, 0xD5, 0x42].concat(new Array(19).fill(0));
            if (sid === 0x22 && d[1] === 0xDB) u = [0x62, 0xD6, 0xDB].concat(new Array(75).fill(1));
            const k = to - 0x43;
            if (F && (k === 0 || k === 1)) {
                if (F.stumm && now >= F.stumm) return 'NO_ERROR';
                const HB = F.ch || 8;
                if (sid === 0x22 && d[1] === 0xDB) { u = [0x62, 0xD6, 0xDB]; for (let i = 1; i <= 15; i++) { const p = i === 7 ? c.low(k, now) : i === HB ? c.head(k, now) : 0; u.push(p, p ? 3 : 0, p ? 0xE8 : 0, 12, 0); } }
                else if (sid === 0x22) u = [0x7F, 0x22, 0x31];
                else if (sid === 0x10) { u = [0x50, d[0]]; if (d[0] === 1) cmd[k].push({ t: now + o.rtt - 40, pwm: null }); }
                else if (sid === 0x31) { u = F.nein ? [0x7F, 0x31, 0x22] : [0x71].concat(d.slice(0, 3)); if (!F.nein && d[3] === undefined) cmd[k].push({ t: now + o.rtt - 40, pwm: null }); else if (!F.nein) { if (d[3] !== HB) throw new Error('falscher Kanal ' + d[3]); cmd[k].push({ t: now + o.rtt - 40, pwm: d[4] }); } }
                setTimeout(() => resp({ errorCode: 'NO_ERROR', udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, to, 0, 0].concat(u)) }), o.rtt - 20);
                return 'NO_ERROR';
            }
            if (sid === 0x10) { u = (o.stand === 'sitzung' && c.kmh > 3 && d[0] === 3) || o.noSession && d[0] === 3 && (o.noSession === true || o.noSession-- > 0) ? [0x7F, 0x10, 0x22] : [0x50, d[0]]; if (d[0] === 3 && c.opens++ % 2) c.fresh = true; if (d[0] === 1) { c.opens = 0; c.fresh = false; } }
            if (sid === 0x2E) {
                const ms = ((d[4] << 8) | d[5]) * 10; u = [0x6E, 0xD5, 0x42];
                if (d[3] === FOG && (o.noFog || (o.fog22 && now < o.fog22))) u = [0x7F, 0x2E, o.noFog ? 0x31 : 0x22];
                else if (o.stand && c.kmh > 3 && ms) u = [0x7F, 0x2E, 0x22];
                else if (d[3] === HIGH && ms && (o.high22 === 'immer' || (o.high22 === 'sitzung' && !c.fresh) || now < o.high22)) u = [0x7F, 0x2E, 0x22];
                else setTimeout(() => { c.lit.forEach((l) => { if (l.fn === d[3] && l.off > now) l.off = now; }); if (ms) c.lit.push({ fn: d[3], on: now, off: now + ms }); }, o.rtt - 40);
            }
            setTimeout(() => resp({ errorCode: 'NO_ERROR', udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, to, 0, 0].concat(u)) }), o.rtt - 20);
            return 'NO_ERROR';
        },
    };
    c.set = (s) => { hist.push({ t: now, s }); };
    c.now = () => now;
    c.speed = (kmh) => { c.kmh = kmh; return cb.speed({ speedVehicleCentreOfGravity: kmh / 0.015625 }); };
    c.cond = (n) => cb.cond({ statusConditionVehicle: n });
    c.flashes = (from, fn) => c.lit.filter((l) => l.fn === (fn || HIGH) && l.on >= (from || 0)).length;
    /** Wie oft das Fernlicht ab from wirklich an- und ausgeht. */
    c.blinks = (from, to) => { let k = 0, was = c.beam(from); for (let t = from; t < to; t += 5) { const b = c.beam(t); if (b && !was) k++; was = b; } return k; };
    c.settings = { get: (k) => c.vals[k], set: (k, v) => { c.vals[k] = v; c.changes.forEach((f) => f(k, v)); }, onChange: (f) => c.changes.push(f) };
    c.log = []; const w = (l) => (s) => { c.log.push(l + s); if (process.env.V) console.log(((now - 1e6) / 1000).toFixed(2) + ' ' + s); };
    c.start = async () => { let b = null; impl.background({ settings: c.settings, signals, log: { info: w(''), warn: w('WARN '), error: w('ERR ') }, dataDir: c.dir, onPanic: (f) => { c.panic = f; } }).then((x) => { b = x; }, (e) => { throw e; }); while (!b) await pass(50); c.b = b; return b; };
    /** Den Ansagen beim Einlernen folgen wie ein Mensch (0,8 s Reaktion). */
    c.follow = async (o2) => {
        const x = o2 || {}; let seen = '';
        await pass(100);
        for (let i = 0; i < 4000 && c.b.st.wizard; i++) {
            const txt = c.b.st.wizard.text;
            if (txt !== seen) { seen = txt; await pass(800); const want = /HALTEN/.test(txt) ? 'pull' : /VORN/.test(txt) ? 'latch' : 'rest'; if (!(x.lazy && x.lazy.test(txt))) c.set(want); }
            await pass(50);
        }
        c.set('rest'); await pass(1500);
        return c.b.st.learned;
    };
    return c;
}
let bad = 0, n = 0;
const ok = (x, m) => { n++; if (!x) bad++; console.log((x ? 'ok   ' : 'FAIL ') + m); };
const done = () => { console.log((n - bad) + ' von ' + n + ' ok'); process.exit(bad ? 1 : 0); };
module.exports = { car, pass, ok, done, HIGH, FOG, rST };
