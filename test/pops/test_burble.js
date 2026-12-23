'use strict';
/* node test/pops/test_burble.js - wann es blubbert, und dass der Klang im Rahmen bleibt. */
const path = require('path');
const { Burble, STYLES } = require(path.join(__dirname, '..', '..', 'tools', 'pops-audiod', 'burble.js'));
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + m); };
const SR = 24000, F = 480, buf = new Float32Array(2 * F);
/** parts: [Dauer s, t => Fahrdaten oder null]; Ergebnis: Knaller je Abschnitt, Spitze, Effektivwert je 20 ms. */
function drive(cfg, parts, seed) {
    const b = new Burble(SR, seed); b.configure(cfg || {}); const pops = [], env = []; let peak = 0;
    for (const [sec, f] of parts) {
        const p0 = b.pops;
        for (let k = 0; k < sec * 50; k++) { const i = f(k / 50); if (i) b.input(i); b.render(buf, F); let e = 0; for (let j = 0; j < 2 * F; j++) { const x = buf[j]; if (!(Math.abs(x) <= 1)) { peak = NaN; } peak = Math.max(peak, Math.abs(x)); e += x * x; } env.push(Math.sqrt(e / 2 / F)); }
        pops.push(b.pops - p0);
    }
    return { pops, peak, env, b };
}
const sum = (f) => { let n = 0; for (let s = 1; s <= 40; s++) n += f(s * 7919); return n / 40; };
const pull = (r0, r1, sec) => [sec, (t) => ({ rpm: r0 + (r1 - r0) * t / sec, throttle: 0.8, torque: 200 })];
const lift = (r0, sec) => [sec, (t) => ({ rpm: Math.max(900, r0 - 900 * t), throttle: 0, torque: -20 })];
const steady = (rpm, th, tq, sec) => [sec, () => ({ rpm, throttle: th, torque: tq })];

let r;
r = sum((s) => drive({}, [pull(2000, 4500, 2.5), lift(4500, 3)], s).pops[1]); ok(r >= 12 && r <= 35, 'dezent: im Schnitt ' + r.toFixed(1) + ' Schlaege nach dem Loslassen bei 4500');
ok(sum((s) => (drive({}, [pull(2000, 4500, 2.5), lift(4500, 3)], s).pops[1] >= 3 ? 1 : 0)) >= 0.95, 'und fast immer mindestens 3');
const by = Object.keys(STYLES).map((k) => sum((s) => { const e = drive({ style: k }, [pull(2000, 4500, 2.5), lift(4500, 3)], s).env.slice(-150).sort((a, b) => b - a).slice(0, 25); return Math.sqrt(e.reduce((m, x) => m + x * x, 0) / 25); })); ok(by[0] < by[1] && by[1] < by[2], 'Sportlich lauter als Dezent, Rallye am lautesten (' + by.map((x) => x.toFixed(2)).join('/') + ')');
ok(by[0] > 0.12, 'Dezent in der Standardeinstellung ist kraeftig genug');
ok(sum((s) => drive({ style: 'rally', level: 100 }, [pull(2000, 6000, 3)], s).pops[0]) === 0, 'beim Beschleunigen still');
ok(sum((s) => drive({}, [steady(2000, 0.12, 60, 20), lift(2000, 3)], s).pops[1]) === 0, 'Stadtverkehr bei 2000 U/min: still');
ok(sum((s) => drive({}, [steady(3200, 0, 70, 20), steady(3200, 0, 60, 5)], s).pops[1]) === 0, 'Tempomat (Pedal 0, Motor zieht): still');
ok(sum((s) => drive({}, [steady(3500, 0, -20, 10)], s).pops[0]) === 0, 'Bergab rollen ohne vorher Gas: still');
r = sum((s) => { const x = drive({}, [pull(2000, 4500, 2.5), lift(4500, 0.4), pull(4100, 4600, 1)], s); return x.env.slice(-40).filter((e) => e > 0.002).length; }); ok(r === 0, 'wieder Gas: sofort Schluss');
ok(sum((s) => drive({}, [pull(2000, 4500, 2.5), lift(4500, 3), steady(1200, 0, 0, 1), steady(3500, 0, -20, 3)], s).pops[3]) === 0, 'danach nicht noch einmal ohne Gas');
r = drive({}, [pull(2000, 4500, 2.5), [0.3, () => ({ rpm: 4300, throttle: 0, torque: -10 })], [4, () => null]]); ok(r.env.slice(-100).every((e) => e === 0) && !r.b.state().burning, 'Daten bleiben aus: still');
ok(sum((s) => drive({}, [[2.5, (t) => ({ rpm: 2000 + 1000 * t, throttle: null, torque: 200 })], [3, (t) => ({ rpm: 4500 - 900 * t, throttle: null, torque: -20 })]], s).pops[1]) >= 5, 'nur Moment, kein Pedal: geht');
ok(sum((s) => drive({}, [[2.5, (t) => ({ rpm: 2000 + 1000 * t, throttle: 0.7, torque: null })], [3, (t) => ({ rpm: 4500 - 900 * t, throttle: 0, torque: null })]], s).pops[1]) >= 5, 'nur Pedal, kein Moment: geht');
const shift = [pull(3000, 5500, 2), [0.15, (t) => ({ rpm: 5500 - 10000 * t, throttle: 0.8, torque: 120 })], pull(4000, 4500, 1)], shifts = (c) => sum((s) => { const p = drive(c, shift, s).pops; return p[1] + p[2]; });
ok(shifts({ shift: true }) >= 3 && shifts({ shift: false }) === 0, 'Hochschalten unter Last knallt, aber nur mit dem Schalter');
ok(sum((s) => drive({}, [pull(2000, 5000, 3), [1.5, (t) => ({ rpm: 5000 - 180 * t, throttle: 0.6, torque: 120 })], steady(3000, 0.5, 120, 0)], s).pops[1]) === 0, 'Drehzahl sinkt langsam unter Last (Berg): kein Schaltknall');
ok(sum((s) => drive({ on: false }, [pull(2000, 5500, 2.5), lift(5500, 3)], s).peak) === 0, 'aus: still');
let top = 0, nan = false; for (const k in STYLES) for (let s = 1; s <= 30; s++) { const p = drive({ style: k, level: 100 }, [pull(2000, 6000, 3), lift(6000, 4)], s * 31).peak; if (p !== p) nan = true; top = Math.max(top, p); }
ok(!nan && top <= 0.9701, 'lauteste Einstellung: Spitze ' + top.toFixed(2) + ', nie dar\u00fcber');
r = drive({}, [[1, () => null]]); r.b.test(); let n = 0; for (let k = 0; k < 250; k++) { r.b.render(buf, F); n = Math.max(n, Math.abs(buf[0])); } ok(r.b.pops >= 3 && !r.b.testing, 'Probe im Stand: ' + r.b.pops + ' Knaller, endet von selbst');
// Sprung an den Kanten? Der Ton faengt und hoert weich auf
r = drive({ style: 'rally', level: 100 }, [pull(2000, 5500, 2.5), lift(5500, 4)]); ok(r.env[r.env.length - 1] < 1e-4, 'klingt sauber aus');
let t0 = process.hrtime(); const b = new Burble(SR); b.input({ rpm: 1000, throttle: 0, torque: 0 }); for (let k = 0; k < 3000; k++) b.render(buf, F); t0 = process.hrtime(t0); console.log('     Rechenzeit still: ' + ((t0[0] * 1e3 + t0[1] / 1e6) / 60).toFixed(2) + ' ms je Sekunde Ton');
console.log(bad ? bad + ' FEHLER' : 'alles ok'); process.exit(bad ? 1 : 0);
