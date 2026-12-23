'use strict';
/* node test/pops/test_e2e.js - der echte Dienst mit dem echten Mischer an einem nachgebildeten CarPlay-Strom, in Echtzeit. */
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), net = require('net');
const T = path.join(__dirname, '..', '..', 'tools', 'pops-audiod'), PY = process.env.POPS_PYTHON || 'python3';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + m); };
/** Unterschied zwischen Gehoertem und Musik, je 10 ms der groesste Wert. */
function diff(dir) {
    const h = fs.readFileSync(path.join(dir, 'heard.s16')), m = fs.readFileSync(path.join(dir, 'music.s16')), a = new Int16Array(h.buffer, h.byteOffset, h.length >> 1), b = new Int16Array(m.buffer, m.byteOffset, m.length >> 1);
    const out = []; let clip = 0, run = 0, seq = 0; for (let k = 0; k < a.length; k += 2) { seq = Math.abs(a[k]) >= 32700 ? seq + 1 : 0; run = Math.max(run, seq); }
    for (let i = 0; i + 960 <= Math.min(a.length, b.length); i += 960) { let p = 0; for (let k = i; k < i + 960; k++) { p = Math.max(p, Math.abs(a[k] - b[k])); if (Math.abs(a[k]) >= 32767) clip++; } out.push(p); }
    return { out, clip, run, sec: out.length / 100 };
}
async function run(name, per, num, code, script, secs, pause) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pops-')), sock = path.join(dir, 's.sock');
    const env = Object.assign({}, process.env, { POPS_SHM_DIR: dir, POPS_SOCKET: sock, POPS_PYTHON: PY });
    const d = cp.spawn(process.execPath, [path.join(T, 'pops-audiod.js')], { env }); const logs = []; d.stdout.on('data', (x) => logs.push(String(x))); d.stderr.on('data', (x) => logs.push('ERR ' + x));
    await wait(500);
    const c = net.connect(sock); let st = {}, rx = ''; c.on('error', () => {}); c.on('data', (x) => { rx += x; const l = rx.split('\n'); rx = l.pop(); l.forEach((y) => { st = JSON.parse(y); }); });
    const send = (m) => c.write(JSON.stringify(m) + '\n');
    send({ op: 'config', cfg: { on: true, style: 'soft', level: 60 } });
    const sim = cp.spawn('python3', [path.join(__dirname, 'carplay_sim.py'), dir, String(secs), String(per), String(num), code].concat(pause || [])); sim.stderr.on('data', (x) => logs.push('SIM ' + x));
    const done = new Promise((r) => sim.on('exit', r));
    await new Promise((r) => sim.stdout.once('data', r)); const t0 = Date.now(), at = () => (Date.now() - t0) / 1000;
    const cpu0 = cpu(d.pid);
    const seen = await script({ send, at, wait, st: () => st, until: async (s) => { while (at() < s) await wait(10); } });
    await done; const cpu1 = cpu(d.pid), r = diff(dir); d.kill('SIGTERM'); await wait(200); d.kill('SIGKILL');
    if (process.env.V) console.log(logs.join(''));
    return Object.assign({ name, seen, st, load: (cpu1 - cpu0) / secs }, r);
}
/** Rechenzeit des Dienstes samt Mischer (s). */
function cpu(pid) { let s = 0; const kids = cp.spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean); [String(pid)].concat(kids).forEach((p) => { try { const f = fs.readFileSync('/proc/' + p + '/stat', 'utf8').split(') ')[1].split(' '); s += (+f[11] + +f[12]) / 100; } catch (e) { /* weg */ } }); return s; }
/** Fahrt: von a bis b (s) linear, 20 Mal pro Sekunde gesendet. */
const drive = async (x, from, to, f) => { while (x.at() < to) { if (x.at() >= from) x.send(Object.assign({ op: 'params' }, f(x.at() - from))); await x.wait(50); } };
const lift = async (x) => {
    await drive(x, 0, 3, () => ({ rpm: 1800, throttle: 0.12, torque: 60 }));
    await drive(x, 3, 5, (t) => ({ rpm: 2200 + 1200 * t, throttle: 0.7, torque: 200 }));
    await drive(x, 5, 8, (t) => ({ rpm: Math.max(1300, 4600 - 1000 * t), throttle: 0, torque: -20 }));
    const st = x.st(); await drive(x, 8, 9.5, () => ({ rpm: 1300, throttle: 0.05, torque: 20 })); return st;
};
const loud = (r, a, b) => Math.max.apply(null, r.out.slice(Math.round(a * 100), Math.round(b * 100)).concat(0)), count = (r, a, b) => r.out.slice(Math.round(a * 100), Math.round(b * 100)).filter((v) => v > 150).length;
(async () => {
    for (const [per, num, code] of [[480, 8, 'h'], [192, 16, 'i'], [256, 12, 'f']]) {
        const r = await run('x', per, num, code, lift, 9.5), n = per + 'x' + num + ' ' + code + ': ';
        ok(r.seen.mixing && r.seen.music === 'CarPlay', n + 'mischt in CarPlay');
        ok(loud(r, 0.3, 4.9) <= 2, n + 'beim Fahren und Gasgeben ist die Musik unveraendert');
        ok(count(r, 5, 7.5) > 8 && loud(r, 5, 7.5) > 800, n + 'nach dem Loslassen blubbert es (' + count(r, 5, 7.5) * 10 + ' ms zu hoeren, Spitze ' + Math.round(loud(r, 5, 7.5) / 327.67) + ' %)');
        ok(loud(r, 8.3, 9.3) <= 2, n + 'danach wieder nur Musik');
        ok(r.run <= 36 && r.clip < 2 * 48000 * 0.02 && r.seen.drops + r.seen.late === 0, n + 'nur einzelne Spitzen stossen an (am laengsten ' + (r.run / 48).toFixed(2) + ' ms, zusammen ' + (r.clip / 96).toFixed(1) + ' ms), keine Aussetzer (' + r.seen.drops + '/' + r.seen.late + ')');
        console.log('     Rechenzeit Dienst + Mischer: ' + (r.load * 100).toFixed(1) + ' % eines Kerns');
    }
    let r = await run('aus', 480, 8, 'h', async (x) => { x.send({ op: 'config', cfg: { on: false } }); return lift(x); }, 9.5);
    ok(loud(r, 0, 9) === 0 && !r.seen.mixing, 'ausgeschaltet: der Musikspeicher bleibt unberuehrt');
    r = await run('probe', 480, 8, 'h', async (x) => { await x.until(1); x.send({ op: 'test' }); await x.until(4); }, 6);
    ok(loud(r, 2, 4.5) > 500 && loud(r, 5.3, 6) <= 2, 'Probe im Stand (Motor aus): ist zu hoeren');
    r = await run('pause', 480, 8, 'h', async (x) => { await drive(x, 0, 2, () => ({ rpm: 1800, throttle: 0.1, torque: 50 })); await drive(x, 2, 4.4, () => ({ rpm: 1800, throttle: 0.1, torque: 50 })); const m = x.st().music; await drive(x, 4.4, 6.5, (t) => ({ rpm: 2500 + 900 * t, throttle: 0.8, torque: 200 })); await drive(x, 6.5, 8.5, (t) => ({ rpm: 4400 - 1000 * t, throttle: 0, torque: -20 })); return m; }, 8.5, ['2', '5']);
    ok(r.seen === null, 'Musik pausiert: der Dienst merkt es'); ok(r.out.slice(-190).filter((v) => v > 150).length > 5, 'Musik laeuft weiter: es blubbert wieder');
    r = await run('weg', 480, 8, 'h', async (x) => { await drive(x, 0, 2, () => ({ rpm: 2500, throttle: 0.6, torque: 150 })); }, 5);
    ok(loud(r, 3.8, 5) <= 2, 'App weg: es wird still');
    r = await run('muell', 480, 8, 'h', async (x) => { ['{', 'null', '[]', '{"op":"params"}', '{"op":"params","rpm":"x","throttle":1e99}', '{"op":"config","cfg":{"level":"NaN","style":"__proto__"}}', '{"op":"config"}'].forEach((m) => x.send(m)); await x.wait(100); return lift(x); }, 9.5);
    ok(r.seen.mixing && count(r, 5, 7.5) > 5, 'unsinnige Nachrichten stoeren nicht');
    console.log(bad ? bad + ' FEHLER' : 'alles ok'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
