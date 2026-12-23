'use strict';
/* node test/pops/test_app.js - die ganze Kette in Echtzeit: Rohsignale -> App -> Dienst -> Mischer -> gehoerter Ton. */
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), Module = require('module');
const R = path.join(__dirname, '..', '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'popsapp-'));
process.env.POPS_SOCKET = path.join(dir, 's.sock');
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let impl = null; const real = Module._load;
Module._load = function (m, p, main) { return m === './kit/mgu' ? { run: (i) => { impl = i; } } : m.indexOf('./kit/') === 0 ? real(path.join(R, 'kit', 'runtime', m.slice(6)), p, main) : real(m, p, main); };
require(path.join(R, 'apps', 'pops', 'main.js'));
/** o: pedal/torque false: gibt es im Auto nicht; late: so oft scheitert das Abo der Drehzahl zuerst */
function car(o) {
    const h = {}, vals = Object.assign({}, o.settings), ch = []; let late = o.late || 0, panic = null;
    const signals = { async watch(i, n, f) { if (/Pedal/.test(i) && o.pedal === false) return { error: 'fehlt' }; if (/FES/.test(i) && o.torque === false) throw new Error('fehlt'); if (/CDS/.test(i) && late-- > 0) return { error: 'noch nicht da' }; Object.assign(h, f); return { available: true }; } };
    const app = JSON.parse(fs.readFileSync(path.join(R, 'apps', 'pops', 'app.json'), 'utf8')); app.settings.forEach((s) => { if (!(s.key in vals)) vals[s.key] = s.default; });
    const bg = { signals, log: { info() {}, warn(x) { if (process.env.V) console.log(x); } }, settings: { get: (k) => vals[k], set(k, v) { vals[k] = v; ch.forEach((f) => f(k)); }, onChange: (f) => ch.push(f) }, onPanic: (f) => { panic = f; } };
    return { bg, vals, panic: (x) => panic(x), send(rpm, pedal, nm) {
        if (h.statusEngineSpeed2) h.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: Math.round(rpm * 4) });
        if (h.AngleAcceleratorPedal) h.AngleAcceleratorPedal({ actualValueAngleAcceleratorPedal: Math.round(pedal / 0.025) });
        if (h.statusActualValueTorque2) h.statusActualValueTorque2({ actualValueTorqueCrankshaft: Math.round(((o.stuck || nm) + 1023.5) * 2) }); } };
}
const daemon = () => { const d = cp.spawn(process.execPath, [path.join(R, 'tools', 'pops-audiod', 'pops-audiod.js')], { env: Object.assign({}, process.env, { POPS_SHM_DIR: dir, POPS_PYTHON: 'python3' }) }); d.stdout.on('data', (x) => process.env.V && console.log(String(x).trim())); d.stderr.on('data', (x) => console.log('ERR ' + x)); return d; };
/** 1 s ruhig, 2 s Gas, 2.5 s Loslassen; liefert, wie viele 10-ms-Stuecke in jedem Teil vom Original abweichen. */
async function lap(c) {
    const n = 8, sim = cp.spawn('python3', [path.join(__dirname, 'carplay_sim.py'), dir, String(n), '480', '8', 'h']), end = new Promise((r) => sim.on('exit', r)); await new Promise((r) => sim.stdout.once('data', r));
    const t0 = Date.now(), at = () => (Date.now() - t0) / 1000;
    while (at() < 7.5) { const t = at(); if (t < 2) c.send(1800 + 20 * Math.sin(9 * t), 12, 60); else if (t < 4.2) c.send(2000 + 1200 * (t - 2), 75, 190); else c.send(Math.max(1200, 4640 - 1000 * (t - 4.2)), 0, -20); await wait(50); }
    await end;
    const rd = (f) => { const b = fs.readFileSync(path.join(dir, f)); return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1))); }, a = rd('heard.s16'), m = rd('music.s16'), cnt = (x, y) => { let k = 0; for (let i = x * 100; i < y * 100; i++) { let p = 0; for (let j = 960 * i; j < 960 * i + 960; j++) p = Math.max(p, Math.abs(a[j] - m[j])); if (p > 150) k++; } return k; };
    return { drive: cnt(0.3, 4.1), lift: cnt(4.2, 7) };
}
(async () => {
    const c = car({ late: 1 }), b = await impl.background(c.bg);
    await wait(300); ok(!b.link.live && /neu starten/.test(b.link.why), 'Dienst fehlt noch: App sagt "' + b.link.why + '"');
    let d = daemon(); await wait(3500); ok(!!b.link.live && b.link.live.version === '1.0.0', 'Dienst da: App verbindet sich von selbst');
    let r = await lap(c); ok(r.drive === 0 && r.lift > 6, 'erstes Abo gescheitert, danach geht es: nur nach dem Loslassen zu h\u00f6ren (' + r.lift * 10 + ' ms)'); ok(b.feed.moved && b.feed.now().throttle === 0, 'Pedal erkannt');
    c.bg.settings.set('on', false); r = await lap(c); ok(r.lift === 0, 'in der App ausgeschaltet: nichts');
    c.bg.settings.set('on', true); c.panic(true); r = await lap(c); ok(r.lift === 0, 'Stop all: nichts'); c.panic(false);
    d.kill('SIGKILL'); await wait(300); ok(!b.link.live, 'Dienst abgest\u00fcrzt: App merkt es'); d = daemon(); await wait(2600); r = await lap(c); ok(r.drive === 0 && r.lift > 3, 'Dienst wieder da: Einstellungen kommen mit, es blubbert wieder');
    for (const [name, o] of [['Moment h\u00e4ngt fest', { stuck: 100 }], ['ohne Pedalsignal', { pedal: false }], ['ohne Momentsignal', { torque: false }], ['nur mit Drehzahl', { pedal: false, torque: false }]]) { const x = car(o); await impl.background(x.bg); await wait(200); r = await lap(x); ok(r.drive === 0 && r.lift > 3, name + ': geht (' + r.lift * 10 + ' ms)'); }
    d.kill('SIGTERM'); await wait(900); ok(!fs.existsSync(process.env.POPS_SOCKET), 'Dienst beendet sich sauber');
    console.log(bad ? bad + ' FEHLER' : 'alles ok'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
