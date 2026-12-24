'use strict';
/* node test/strecke/trackday.js - der Coach gegen einen nachgebildeten Streckentag. */
const fs = require('fs'), path = require('path');
const { auto, pass, ok, done } = require('./auto.js');
const C = require('../../apps/trackday/coach.js');
const all = (v) => ({ FL: v, FR: v, RL: v, RR: v });
const COLD = 15, W = ['FL', 'FR', 'RL', 'RR'];
/** fahren: s Sekunden, g mittlere Querlast, kmh; Oel/Wasser/Reifen laufen gegen ihre Endwerte. Druck folgt der Temperatur (Gasgesetz). */
async function drive(c, s, o) {
    const x = c.x, m = c.air = c.air || W.reduce((a, w) => { a[w] = (x.p[w] + 1.013) / (x.t[w] + 273.15); return a; }, {}), says = [];
    for (let i = 0; i < s * 2; i++) {
        const k = i / 2, f = 1 - Math.exp(-0.5 / (o.tau || 240));
        x.speed = o.kmh ? o.kmh * (1 + 0.3 * Math.sin(k / 6)) : 0; x.rpm = o.rpm === undefined ? (o.kmh ? 4500 : 800) : o.rpm;
        x.gLat = o.g * Math.sin(k / 5) * 1.4; x.gLong = o.g * Math.cos(k / 5) * 1.2;
        x.oil += (o.oil - x.oil) * f; x.coolant += (o.coolant - x.coolant) * f * 1.5;
        W.forEach((w) => { if (x.t) x.t[w] += (o.tyre + (w === 'FR' ? o.tyre > 40 ? 8 : 0 : w[0] === 'R' && o.tyre > 40 ? -8 : 0) - x.t[w]) * f; if (x.p) x.p[w] = m[w] * (x.t[w] + 273.15) - 1.013; });
        x.fuel = Math.max(0, x.fuel - (o.burn || 0) / 120);
        c.send(); await pass(500);
        const a = c.b.advice()[0].text; if (says[says.length - 1] !== a) says.push(a);
    }
    return says;
}
const fresh = (o) => { const c = auto('trackday', o); Object.assign(c.x, { p: all(2.3), t: all(COLD), soll: { FL: 2.3, FR: 2.3, RL: 2.1, RR: 2.1 } }); c.x.p.RL = c.x.p.RR = 2.1; return c; };
(async () => {
    /* --- ein ganzer Tag --- */
    let c = fresh({ bias: 0.06 }), b = await c.start(), st = b.st;
    let s = await drive(c, 60, { g: 0, kmh: 0, oil: 60, coolant: 70, tyre: 15 });
    ok(/Öl noch kalt/.test(s.join()) && st.phase === 'wait', 'Stand, Motor an: Öl noch kalt'); ok(Math.abs(b.data().gLat) < 0.01, 'Versatz des Beschleunigungssensors im Stand gelernt');
    s = await drive(c, 600, { g: 0.12, kmh: 60, oil: 95, coolant: 92, tyre: 25 }); ok(st.phase === 'wait', 'Anfahrt über Land: kein Stint (Last ' + st.load.toFixed(2) + ')'); ok(/Reifen noch kalt/.test(b.advice()[0].text), 'Öl warm, Reifen noch kalt');
    s = await drive(c, 600, { g: 0.1, kmh: 130, oil: 98, coolant: 95, tyre: 32 }); ok(st.phase === 'wait', 'Autobahn: kein Stint');
    s = await drive(c, 60, { g: 0.7, kmh: 110, oil: 126, coolant: 104, tyre: 78, burn: 1.1 }); ok(st.phase === 'run', 'Strecke: Stint beginnt von selbst');
    s = await drive(c, 780, { g: 0.7, kmh: 110, oil: 126, coolant: 104, tyre: 78, burn: 1.1 }); ok(/Reifendruck zu hoch/.test(s.join()) && /vorne rechts|alle vier/.test(b.advice()[0].detail), 'Reifen warm, Druck über Ziel: ' + b.advice()[0].detail);
    ok(st.burn() > 0.8 && st.burn() < 1.5, 'Verbrauch im Stint: ' + st.burn().toFixed(2) + ' l/min');
    s = await drive(c, 150, { g: 0.7, kmh: 110, oil: 126, coolant: 104, tyre: 78, burn: 1.1 }); ok(/Zeit für die Abkühlrunde/.test(s.join()), 'nach 15 Minuten: Abkühlrunde');
    s = await drive(c, 120, { g: 0.7, kmh: 110, oil: 160, coolant: 104, tyre: 78, tau: 120 }); ok(s.indexOf('Abkühlrunde fahren') >= 0 && s.indexOf('Öl überhitzt') > s.indexOf('Abkühlrunde fahren'), 'Öl steigt: erst Abkühlrunde, dann überhitzt (' + s.join(' > ') + ')');
    s = await drive(c, 130, { g: 0.08, kmh: 70, oil: 108, coolant: 95, tyre: 70, tau: 60 }); ok(st.phase === 'cool', 'Abkühlrunde: Stint zu Ende'); ok(st.done.length === 1 && Math.abs(st.done[0].ms / 60000 - 18.8) < 1.6 && st.done[0].oil > 135, '     protokolliert: ' + (st.done[0].ms / 60000).toFixed(1) + ' min, Öl ' + st.done[0].oil);
    s = await drive(c, 20, { g: 0, kmh: 0, oil: 105, coolant: 95, tyre: 60 }); ok(/noch \d+ s laufen lassen/.test(s.join()) || /ablassen/.test(b.advice().map((a) => a.text).join()), 'Box, Motor läuft: Nachlauf');
    s = await drive(c, 200, { g: 0, kmh: 0, rpm: 0, oil: 95, coolant: 90, tyre: 40, tau: 600 }); const off = b.advice().filter((a) => a.text === 'Jetzt Luft ablassen')[0]; ok(!!off, 'Box: ' + (off && off.detail));
    const rows = C.plan(b.data(), st, b.opts().ziel); ok(rows.every((r) => r.set >= 2 && r.set <= r.now + 0.05 && r.cold >= 2 && r.cold <= r.set), 'Vorschläge: jetzt ' + rows.map((r) => r.set) + ', kalt ' + rows.map((r) => r.cold));
    // Vorschlag befolgen: der naechste Stint endet am Ziel
    rows.forEach((r) => { c.x.p[r.w] = r.set; }); c.air = null; c.send(); await pass(1500); ok(!b.advice().some((a) => a.text === 'Jetzt Luft ablassen'), 'abgelassen: Hinweis weg');
    c.x.fuel = 30; await drive(c, 840, { g: 0.7, kmh: 110, oil: 124, coolant: 104, tyre: 80, burn: 1.1 }); const z = b.opts().ziel; ok(W.every((w) => Math.abs(c.x.p[w] - z[w]) <= 0.2), 'nächster Stint: warm ' + W.map((w) => c.x.p[w].toFixed(2)) + ', Ziel ' + W.map((w) => z[w]));
    s = await drive(c, 420, { g: 0.7, kmh: 110, oil: 124, coolant: 104, tyre: 80, burn: 1.1 }); ok(/Sprit wird knapp/.test(b.advice().map((a) => a.text).join()), 'Sprit unter 10 l');
    b.toggle(); ok(st.phase === 'cool' && st.done.length === 2, 'Stint von Hand beendet'); await drive(c, 40, { g: 0.05, kmh: 40, oil: 110, coolant: 95, tyre: 60 });
    await drive(c, 5400, { g: 0, kmh: 0, rpm: 0, oil: 20, coolant: 20, tyre: 15, tau: 900 }); ok(b.advice().some((a) => /Heimfahrt/.test(a.text)), 'abends: ' + b.advice().map((a) => a.text + ' - ' + a.detail)[0]);
    const f = JSON.parse(fs.readFileSync(path.join(c.dir, 'stints.json'))); ok(f.length === 2 && f[0].when > 0, 'gespeichert'); ok(c.sent.length === 0, 'nichts gesendet');
    const c2 = fresh({ dir: c.dir }), b2 = await c2.start(); ok(b2.st.done.length === 2 && b2.st.phase === 'wait', 'Neustart: Protokoll noch da'); b2.clear(); ok(JSON.parse(fs.readFileSync(path.join(c.dir, 'stints.json'))).length === 0, 'gelöscht');
    fs.writeFileSync(path.join(c.dir, 'stints.json'), '{kaputt'); const c3 = fresh({ dir: c.dir }), b3 = await c3.start(); ok(b3.st.done.length === 0, 'kaputte Datei: startet leer');

    /* --- andere Autos --- */
    for (const [name, o] of [['psi und Fahrenheit', { unit: { press: 3, temp: 2 } }], ['kPa', { unit: { press: 2, temp: 1 } }], ['Einheit unbekannt, bar', { unit: { press: 0, temp: 0 } }], ['Dienste erst beim dritten Versuch', { late: { TPMS: 2, CDS: 2, Vehicle2: 2, CDS2: 2 } }]]) {
        c = fresh(o); b = await c.start(); await pass(12000); c.send(); c.send(); await pass(100); ok(Math.abs(b.live.v.p.FL - 2.3) < 0.06 && Math.abs(b.live.v.t.FL - 15) < 1 && b.live.v.oil === 20, name + ': ' + b.live.v.p.FL.toFixed(2) + ' bar, ' + b.live.v.t.FL.toFixed(0) + ' Grad');
    }
    c = fresh({ noTpms: true }); b = await c.start(); c.x.p = c.x.t = c.x.soll = null; c.x.oil = 95; c.x.coolant = 90; c.x.rpm = 900; c.send(); await pass(1500); ok(b.advice()[0].level === 'ok', 'ohne Reifensensoren: Öl und Wasser gehen trotzdem'); ok(C.plan(b.data(), b.st, b.opts().ziel).every((r) => r.now === null && r.set === null && r.ziel === null), '     keine erfundenen Werte');
    c.x.oil = 145; c.send(); await pass(100); ok(b.advice()[0].text === 'Öl überhitzt', '     warnt bei 145 Grad Öl');
    c = fresh({}); b = await c.start(); await pass(1000); ok(b.advice()[0].text === 'Warte auf Daten', 'noch keine Signale: wartet');
    c.x.p.RL = 1.3; c.x.t = all(60); c.send(); await pass(100); ok(b.advice()[0].text === 'Reifen verliert Luft' && /hinten links/.test(b.advice()[0].detail), 'Plattfuss: ' + b.advice()[0].detail);
    c = fresh({ settings: { front: '2.4', rear: '2.2', oil: 120, stint: 10 } }); b = await c.start(); ok(b.opts().ziel.FL === 2.4 && b.opts().ziel.RR === 2.2 && b.opts().oilMax === 120, 'eigene Ziele');
    // Beschleunigung faellt mitten im Stint aus: haengt nicht fest
    c = fresh({}); b = await c.start(); c.x.oil = 95; await drive(c, 90, { g: 0.7, kmh: 110, oil: 110, coolant: 95, tyre: 60 }); ok(b.st.phase === 'run', 'Stint läuft'); await pass(300000); ok(b.st.phase !== 'run', 'Signale weg: Stint endet, statt ewig zu laufen');
    // einmal sportlich ueberholt ist kein Stint
    c = fresh({}); b = await c.start(); await drive(c, 60, { g: 0.1, kmh: 80, oil: 95, coolant: 90, tyre: 25 }); await drive(c, 7, { g: 0.7, kmh: 100, oil: 95, coolant: 90, tyre: 25 }); await drive(c, 60, { g: 0.1, kmh: 80, oil: 95, coolant: 90, tyre: 25 }); ok(b.st.phase === 'wait' && !b.st.done.length, 'kurz sportlich: kein Stint');
    // nach der Strecke direkt auf die Autobahn
    await drive(c, 300, { g: 0.7, kmh: 110, oil: 115, coolant: 100, tyre: 70 }); await drive(c, 260, { g: 0.06, kmh: 130, oil: 100, coolant: 92, tyre: 35 }); ok(b.st.phase !== 'run' && b.st.done.length === 1, 'von der Strecke auf die Autobahn: Stint zu Ende');
    done();
})().catch((e) => { console.error(e); process.exit(1); });
