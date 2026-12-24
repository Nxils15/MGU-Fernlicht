'use strict';
/* node test/strecke/stage1.js - Leistungsvergleich und Waechter gegen einen nachgebildeten 118i mit bekannter Leistung. */
const fs = require('fs'), path = require('path');
const { auto, pass, ok, done, G0 } = require('./auto.js');
const P = require('../../apps/stage1/pulls.js');
/* Moment in Nm ueber Drehzahl: 118i Serie 140 PS / 220 Nm, Stage 1 etwa 180 PS / 300 Nm */
const interp = (T, x) => { let i = 0; while (i < T.length - 2 && T[i + 1][0] < x) i++; const [a, b] = [T[i], T[i + 1]]; return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0]))); };
const MAPS = { serie: [[1000, 120], [1500, 220], [4200, 220], [4600, 214], [6500, 151]], stage1: [[1000, 130], [1800, 290], [2200, 300], [4000, 295], [5000, 252], [6500, 170]] };
const PS = (T, r) => interp(T, r) * r * Math.PI / 30 / 735.5, top = (T) => { let m = 0; for (let r = 1500; r < 6200; r += 50) m = Math.max(m, PS(T, r)); return m; };
const K = { 2: 63.5, 3: 41.5, 4: 29.5 };          // U/min je km/h
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
/** Steuergeraet: kennt die BMW-Kennungen (own), nur OBD (obd) oder nichts. s: Zustand, den die Fahrt schreibt. */
const E = () => ({ boost: 1.0, target: 1.0, rail: 60, knock: 0, iat: 30, baro: 1.0, mis: [0, 0, 0] });
const be = (x, n) => { const o = []; x = Math.round(x); if (x < 0) x += Math.pow(2, 8 * n); for (let i = n - 1; i >= 0; i--) o.push(Math.floor(x / Math.pow(256, i)) & 255); return o; };
function dme(s, mode) {
    const own = { 0x4205: () => be(s.boost / 0.000078125, 2), 0x4AB0: () => be(s.target / 0.0000390625, 2), 0x58EF: () => be(s.rail / 0.005, 2), 0x554C: () => be(-s.knock / 0.375, 1), 0x59D4: () => be((s.iat + 273.15) / 0.0234375, 2), 0x4201: () => be(s.baro / 0.0000390625, 2) };
    const std = { 0xF470: () => [15].concat(be(s.target / 0.0003125, 2), be(s.boost / 0.0003125, 2), [0, 0, 0, 0, 0]), 0xF423: () => be(s.rail * 10, 2), 0xF40F: () => [Math.round(s.iat + 40)], 0xF433: () => [Math.round(s.baro * 100)] };
    return (sid, d) => {
        if (mode === 'stumm') return null;
        if (sid === 0x22) {
            if (d[0] === 0xF6 && mode === 'obd') { const i = d[1] - 0xA2; return d[1] === 0xA0 ? [0x62, 0xF6, 0xA0, 0x70, 0, 0, 0] : [0x62, 0xF6, d[1], 0x0B, 0x24, 0, 0, 0, 0, 255, 255, 0x0C, 0x24].concat(be(s.mis[i], 2), [0, 0, 255, 255]); }
            if (mode === 'einzeln' && d.length > 2) return [0x7F, 0x22, 0x13];
            let o = [0x62]; for (let i = 0; i < d.length; i += 2) { const id = d[i] * 256 + d[i + 1], f = (mode === 'obd' ? std : own)[id]; if (f) o = o.concat([d[i], d[i + 1]], f()); } return o.length > 1 ? o : [0x7F, 0x22, 0x31];
        }
        if (sid === 6 && mode !== 'obd') { if (d[0] === 0xA0) return [0x46, 0xA0, 0x70, 0, 0, 0]; const i = d[0] - 0xA2; return [0x46, d[0], 0x0B, 0x24, 0, 0, 0, 0, 255, 255, d[0], 0x0C, 0x24].concat(be(s.mis[i], 2), [0, 0, 255, 255]); }
        return [0x7F, sid, 0x11];
    };
}
/**
 * Eine Vollgasfahrt: erst 4 s mit konstantem Tempo, dann Pedal durch. o: map, gear, from, to, slope (%), wind (km/h),
 * lost (Anteil Leistung), dev (bar unter Soll), rail, knock, iat, mis: [..], pedal (%), oil, coolant, ecuLies
 */
async function pull(c, s, o) {
    o = Object.assign({ gear: 3, from: 2300, to: 6200, slope: 0, wind: 0, lost: 0, dev: 0, rail: 1, knock: 0.8, iat: 32, pedal: 100, oil: 98, coolant: 96 }, o);
    const x = c.x, m = 1450, k = K[o.gear], loss = 0.15; let v = o.from / k, a = 0, af = 0, n = 0; const g = G0 * o.slope / 100;
    x.gear = o.gear; x.oil = o.oil; x.coolant = o.coolant; s.iat = o.iat - 6;
    const step = async (full) => {
        const rpm = v * k, w = rpm * Math.PI / 30, vm = v / 3.6, T = full ? interp(MAPS[o.map], rpm) * (1 - o.lost) * o.pedal / 100 : null;
        const drag = 0.5 * 1.2 * 0.66 * Math.pow((v + o.wind) / 3.6, 2) + 0.013 * m * G0, spin = 40 + 0.2 * (w / vm) * (w / vm);
        a = full ? (T * w * (1 - loss) / vm - drag - m * g) / (m + spin) : 0; v += a * 0.02 * 3.6; af += (a - af) * 0.25;
        x.rpm = rpm + rnd() * 6; x.gLong = (af + g) / G0 + 0.02 * af / 3 + rnd() * 0.006; x.torque = full ? T * (o.ecuLies || 1) : 45; c.ped = full ? o.pedal : 18;
        if (full) { s.target = 1.0 + T / 330 * 1.1; s.boost = s.target - o.dev + rnd() * 0.02 - Math.max(0, 0.6 - n * 0.02) * 0.8; s.rail = (120 + rpm / 60) * o.rail; s.knock = o.knock; s.iat = o.iat - 6 + 6 * Math.min(1, n / 200); } else { s.target = s.boost = 1.05; s.rail = 80; s.knock = 0; }
        c.send('statusEngineSpeed2', 'statusLongitudinalAccelerationMassCenter'); if (n % 5 === 0) { x.speed = v; c.send('statusCarSpeed2', 'statusActualValueTorque2', 'statusGearboxDrive', 'statusEngineTemperature'); if (c.h.AngleAcceleratorPedal) c.h.AngleAcceleratorPedal({ actualValueAngleAcceleratorPedal: Math.round(c.ped / 0.025) }); }
        n++; await pass(20);
    };
    for (let i = 0; i < 200; i++) await step(false);
    n = 0; while (v * k < o.to && n < 1500) await step(true);
    (o.mis || []).forEach((q, i) => { s.mis[i] += q; });
    n = 0; for (let i = 0; i < 40; i++) await step(false);
    for (let i = 0; i < 90; i++) { x.rpm = 1500; x.gLong = 0; x.torque = 30; c.ped = 5; c.send('statusEngineSpeed2', 'statusLongitudinalAccelerationMassCenter'); if (c.h.AngleAcceleratorPedal) c.h.AngleAcceleratorPedal({ actualValueAngleAcceleratorPedal: 200 }); await pass(50); }
    return c.b.st.runs[0];
}
async function ready(o) {
    const s = E(), c = auto('stage1', Object.assign({ bias: 0.04, dme: o && o.mode === 'aus' ? undefined : dme(s, o && o.mode || 'own') }, o)); c.s = s;
    await c.start(); Object.assign(c.x, { rpm: 850, oil: 90, coolant: 90, outside: 14 });
    for (let i = 0; i < 80; i++) { c.send(); if (c.h.AngleAcceleratorPedal) c.h.AngleAcceleratorPedal({ actualValueAngleAcceleratorPedal: i % 10 < 5 ? 0 : 1000 }); await pass(100); }
    return c;
}
const item = (r, k) => r.items.filter((x) => x.key === k)[0], lev = (r) => r.items.filter((x) => x.level === 'warn' || x.level === 'crit').map((x) => x.key + ':' + x.level).join(' ');
(async () => {
    const real = { a: top(MAPS.serie), b: top(MAPS.stage1) };
    /* --- vorher und nachher --- */
    let c = await ready(), s = c.s, b = c.b, r;
    ok(b.ecu.probed && !!b.ecu.multi && b.ecu.multi.keys.length === 5 && b.ecu.cyl === 3, 'Motor gefragt: ' + b.ecu.state + ', 3 Zylinder'); ok(Math.abs(b.ecu.baro - 1.0) < 0.01, '     Luftdruck ' + b.ecu.baro);
    const cond = [{}, { slope: 0.6 }, { slope: -0.5 }, { wind: 6 }, { wind: -5 }];
    for (const x of cond) r = await pull(c, s, Object.assign({ map: 'serie' }, x));
    ok(b.st.runs.length === 5 && b.st.runs.every((x) => x.tag === 'serie' && x.gear === 3 && x.full), '5 Fahrten Serie aufgezeichnet: ' + b.st.runs.map((x) => x.ps + ' PS').join(', '));
    ok(b.st.runs.every((x) => x.reads > 20), '     Motorwerte je Fahrt: ' + b.st.runs.map((x) => x.reads)); ok(b.st.runs.slice(0, 3).every((x) => lev(x) === ''), '     Wächter ruhig: ' + b.st.runs.map(lev).join('|'));
    let cmp = b.compare(); ok(cmp.a.n === 5 && !cmp.b && cmp.dPs === null && Math.abs(cmp.a.ps - real.a) < real.a * 0.05, '     Mittel ' + cmp.a.ps.toFixed(0) + ' PS (wirklich ' + real.a.toFixed(0) + '), ' + cmp.a.nm.toFixed(0) + ' Nm (220)');
    b.setTag('stage1'); for (const x of cond) r = await pull(c, s, Object.assign({ map: 'stage1' }, x));
    cmp = b.compare(); ok(Math.abs(cmp.dPs - (real.b - real.a)) < 5 && Math.abs(cmp.dNm - 80) < 10, 'Stage 1: +' + cmp.dPs.toFixed(0) + ' PS (wirklich +' + (real.b - real.a).toFixed(0) + '), +' + cmp.dNm.toFixed(0) + ' Nm (+80), laut Motor +' + cmp.dEcu.toFixed(0) + ' Nm');
    ok(b.st.runs.slice(0, 5).every((x) => lev(x) === ''), '     Wächter ruhig: ' + b.st.runs.slice(0, 5).map(lev).join('|')); ok(item(r, 'power').ref !== null && item(r, 'rail').level === 'ok', '     Referenz steht: ' + item(r, 'power').ref + ', ' + item(r, 'rail').ref);

    /* --- Defekte --- */
    const M = { map: 'stage1' }, T = async (name, o, want) => { const x = await pull(c, s, Object.assign({}, M, o)); const got = lev(x); ok(want.test(got), name + ': ' + (got || 'ruhig') + ' - ' + x.items.filter((y) => y.level === x.level).map((y) => y.name + ' ' + y.value + ' ' + y.text)[0]); b.drop(x.nr); return x; };
    await T('Schlauch leicht undicht', { dev: 0.2, lost: 0.06 }, /boost:warn/); await T('Schlauch ab', { dev: 0.45, lost: 0.25 }, /power:crit.*boost:crit/); await T('zu viel Ladedruck', { dev: -0.27 }, /^boost:warn$/);
    await T('Benzindruck bricht ein', { rail: 0.8 }, /^rail:warn$/); await T('Benzindruck stark', { rail: 0.6, lost: 0.12 }, /power:(warn|crit).*rail:crit/);
    await T('Klopfen', { knock: 4.5 }, /^knock:warn$/); await T('starkes Klopfen', { knock: 7.5, lost: 0.08 }, /knock:crit/); await T('Aussetzer Zylinder 2', { mis: [0, 6, 0] }, /^mis:warn$/); await T('nächste Fahrt ohne neue Aussetzer', {}, /^$/);
    await T('heiße Ladeluft', { iat: 68, lost: 0.06 }, /^iat:warn$/); await T('heißes Öl', { oil: 128 }, /^oil:warn$/); await T('kaltes Öl', { oil: 55 }, /^oil:warn$/); await T('Kühlwasser', { coolant: 119 }, /^coolant:crit$/);
    await T('schleichender Leistungsverlust', { lost: 0.07 }, /^power:warn$/); r = await T('starker Gegenwind', { wind: 28 }, /^$/); ok(item(r, 'power').level !== 'ok' ? item(r, 'power').level === 'info' : true, '     Wind ist kein Alarm: ' + item(r, 'power').value + ', ' + item(r, 'power').text);
    await T('Bergauf 3 %', { slope: 3 }, /^$/);

    await T('drei Werte gelb', { dev: 0.2, rail: 0.82, knock: 4 }, /boost:warn rail:warn knock:warn/).then((x) => ok(x.level === 'crit', '     zusammen rot'));
    { const f = []; for (let i = 90; i > 0; i--) f.push({ nr: i, tag: i <= 5 ? 'serie' : 'stage1' }); const q = P.prune(f); ok(q.filter((x) => x.tag === 'serie').length === 5 && q.length === 45 && q[0].nr === 90 && q.some((x) => x.nr === 6), 'viele Streckenfahrten: Serie und Referenz bleiben'); }
    r = await pull(c, s, Object.assign({}, M, { iat: 72, lost: 0.12 })); ok(Math.abs(b.compare().dPs - cmp.dPs) < 1.5, 'überhitzte Fahrt verfälscht den Vergleich nicht (+' + b.compare().dPs.toFixed(0) + ' PS)'); b.drop(r.nr);
    /* --- was nicht zaehlen darf --- */
    let n = b.st.runs.length; await pull(c, s, { map: 'stage1', pedal: 60 }); ok(b.st.runs.length === n, 'Halbgas: zählt nicht'); await pull(c, s, { map: 'stage1', from: 3000, to: 4000 }); ok(b.st.runs.length === n && /zu kurz/.test(b.st.note), 'zu kurz: ' + b.st.note);
    await pull(c, s, { map: 'stage1', gear: 2 }); ok(b.st.runs.length === n + 1 && b.st.runs[0].gear === 2 && item(b.st.runs[0], 'power').level === 'none', '2. Gang: eigene Gruppe, kein falsches Urteil'); ok(Math.abs(b.compare().dPs - cmp.dPs) < 0.01, '     verändert den Vergleich im 3. Gang nicht'); b.drop(b.st.runs[0].nr);
    c.vals.weight = 1600; await pull(c, s, { map: 'stage1' }); ok(b.compare().left === n && item(b.st.runs[0], 'power').level === 'none', 'anderes Gewicht: wird nicht mit den alten vermischt'); b.drop(b.st.runs[0].nr); c.vals.weight = 1450;
    b.renew(); await pull(c, s, { map: 'stage1' }); ok(item(b.st.runs[0], 'power').level === 'none' && b.refs() === 1, 'Referenz neu: fängt von vorne an');
    /* --- nur gelesen, und nur bei Vollgas --- */
    ok(c.sent.every((q) => q.to === 0x12 && [0x22, 0x06, 0x01].indexOf(q.sid) >= 0), 'gesendet nur Leseanfragen an den Motor (' + c.sent.length + ')'); let k0 = c.sent.length; for (let i = 0; i < 600; i++) { c.x.rpm = 2000 + i % 9; c.x.speed = 80; c.send(); await pass(100); } ok(c.sent.length === k0, 'normale Fahrt: keine einzige Anfrage');
    c.vals.watch = false; k0 = c.sent.length; r = await pull(c, s, { map: 'stage1' }); ok(c.sent.length === k0 && r.reads === 0 && item(r, 'boost').level === 'none' && r.ps > 150, 'Mitlesen aus: keine Anfrage, Leistung geht trotzdem'); c.vals.watch = true;
    c.panic(true); k0 = c.sent.length; await pull(c, s, { map: 'stage1' }); ok(c.sent.length === k0, 'Stop all: keine Anfrage'); c.panic(false);
    /* --- Neustart --- */
    n = b.st.runs.length; const c2 = await ready({ dir: c.dir, settings: c.vals }); ok(c2.b.st.runs.length === n && Math.abs(c2.b.compare().dPs - b.compare().dPs) < 0.01, 'Neustart: ' + n + ' Fahrten noch da'); r = await pull(c2, c2.s, { map: 'stage1' }); ok(r.nr > Math.max.apply(null, b.st.runs.map((x) => x.nr)), '     Nummern laufen weiter');
    ok(fs.statSync(path.join(c.dir, 'fahrten.json')).size < 200000, '     Datei ' + Math.round(fs.statSync(path.join(c.dir, 'fahrten.json')).size / 1024) + ' kB'); fs.writeFileSync(path.join(c.dir, 'fahrten.json'), '{"runs":[{"nr":1},null'); const c3 = await ready({ dir: c.dir }); ok(c3.b.st.runs.length === 0, 'kaputte Datei: startet leer'); fs.writeFileSync(path.join(c.dir, 'fahrten.json'), '{"runs":[{"nr":1},null,5]}'); const c4 = await ready({ dir: c.dir }); ok(c4.b.st.runs.length === 0, 'halbe Einträge: ignoriert');
    /* --- andere Steuergeraete --- */
    for (const [name, o, f] of [['nur genormte Werte', { mode: 'obd' }, (x, e) => !e.multi && x.dev !== null && x.rail > 100 && x.knock === null && x.mis], ['keine Sammelanfragen', { mode: 'einzeln' }, (x, e) => !e.multi && x.dev !== null && x.knock !== null], ['langsame Verbindung, 300 ms', { rtt: 300 }, (x) => x.dev !== null], ['Motor antwortet nie', { mode: 'stumm' }, (x) => x.dev === null && x.reads === 0], ['lehnt alles ab', { mode: 'aus' }, (x) => x.dev === null && x.reads === 0]]) {
        c = await ready(o); await pass(60000); r = await pull(c, c.s, { map: 'serie' }); ok(!!r && Math.abs(r.ps - real.a) < 9 && f(r, c.b.ecu) && lev(r) === '', name + ': ' + (r ? r.ps + ' PS, Ladedruck ' + r.boost + ', Benzin ' + r.rail + ', ' + r.reads + ' Messpunkte' : 'keine Fahrt') + ' (' + c.b.ecu.state + ')');
    }
    // Signale reissen mitten in der Fahrt ab
    c = await ready(); { const s0 = c.send; let k = 0; c.send = (...a) => { if (++k < 700) s0(...a); }; await pull(c, c.s, { map: 'serie' }); await pass(6000); ok(!c.b.st.busy, 'Signale fallen mitten in der Fahrt aus: hängt nicht fest'); k0 = c.sent.length; await pass(20000); ok(c.sent.length === k0, '     und fragt nicht weiter'); }
    // ohne Pedal, Gang und Moment
    const drop = ['AngleAcceleratorPedal', 'statusGearboxDrive', 'statusActualValueTorque2']; c = auto('stage1', { dme: dme(E(), 'own') }); c.s = E(); await c.start(); drop.forEach((x) => { delete c.h[x]; }); Object.assign(c.x, { rpm: 850, oil: 90, coolant: 90, outside: 14 }); for (let i = 0; i < 40; i++) { c.send(); await pass(100); }
    r = await pull(c, c.s, { map: 'serie' }); ok(!!r && r.gear === null && r.full === null && r.ecuNm === null && Math.abs(r.ps - real.a) < 9, 'Auto meldet weder Pedal noch Gang noch Moment: ' + (r && r.ps) + ' PS');
    done();
})().catch((e) => { console.error(e); process.exit(1); });
