'use strict';
/* node test/test.js - Hebel-Logik und Einlernen fuer sich (die ganze App prueft test/app.js). */
const path = require('path'), A = path.join(__dirname, '..', 'apps', 'trackflash');
const { Stalk, Learn, Trigger, pickOf, FULL, DAY, BEAM, MAIN } = require(path.join(A, 'stalk.js'));
const { clearOf, holdOf } = require(path.join(A, 'flasher.js'));
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + m); };
const feed = (mode, seq) => { const tr = new Trigger(mode), out = []; let t = 0; seq.forEach(([s, ms]) => { for (let i = 0; i < ms; i += 50, t += 50) { const r = tr.feed(s, t); if (r) out.push(r + '@' + t); } }); return out.join(); };
ok(feed('hold', [['rest', 500], ['pull', 900], ['rest', 300]]) === 'start@500', 'Halten: startet sofort, einmal');
ok(feed('hold', [['rest', 500], ['latch', 100], ['pull', 900], ['rest', 300]]) === 'start@600', 'Halten: "Fernlicht an" kommt kurz vor "gezogen": startet');
ok(feed('hold', [['rest', 500], ['latch', 5000], ['rest', 300]]) === '', 'Halten: Dauerfernlicht startet nichts');
ok(feed('hold', [['rest', 500], ['on', 900], ['rest', 300]]) === '', 'Halten: ohne Einlernen startet nichts');
ok(feed('hold', [['rest', 500], ['latch', 2000], ['pull', 300], ['rest', 500]]) === '', 'Halten: Dauerfernlicht durch Ziehen ausschalten blitzt nicht');
ok(feed('hold', [['pull', 500]]) === '', 'Halten: beim Einschalten schon gezogen: nichts');
ok(feed('hold', [['rest', 500], ['pull', 300], ['rest', 50], ['pull', 300]]) === 'start@500', 'Halten: Wackler zaehlt nicht als neuer Zug');
ok(feed('tap', [['rest', 500], ['on', 300], ['rest', 300]]) === 'salvo@800', 'Antippen: Salve nach dem Loslassen');
ok(feed('tap', [['rest', 500], ['latch', 50], ['pull', 250], ['rest', 300]]) === 'salvo@800', 'Antippen: eingelernt ebenso');
ok(feed('tap', [['rest', 500], ['on', 1500], ['rest', 300]]) === '', 'Antippen: lang gezogen: normal');
ok(feed('tap', [['rest', 500], ['latch', 300], ['rest', 300]]) === '', 'Antippen: kurz Dauerfernlicht: normal');
ok(feed('taphold', [['rest', 500], ['on', 300], ['rest', 300], ['on', 2000]]) === 'start@1100', 'Tippen + halten: startet beim zweiten Zug');
ok(feed('taphold', [['rest', 500], ['on', 5000], ['rest', 300]]) === '', 'Tippen + halten: Dauerfernlicht startet nichts');
ok(feed('taphold', [['rest', 500], ['on', 300], ['rest', 1500], ['on', 2000]]) === '', 'Tippen + halten: zu spaet: nichts');
const v = (b, m) => { const o = { [BEAM]: b, 'Vehicle2.statusLightStatus.statusLowBeam': 'EIN' }; if (m) o[MAIN] = m; return o; };
function learnCar(x, pick) {
    const l = new Learn(0, x.first || x.rest, pick); let t = 0, step = -1, at = 0, r = false, z = 0;
    while (!r && t < 60000) {
        if (l.step !== step) { step = l.step; at = t; }
        const id = (pick ? DAY : FULL)[step].id, w = t - at;
        if (w >= 800) { const s = id === 'latch' && x.via && w < 950 ? x.via : id === 'pull' ? x.pull : id === 'latch' ? x.latch : id === 'rest' && x.first ? x.first : x.rest; l.values(Object.assign({ 'Vehicle2.statusLightStatus.zaehler': z++ }, s), t); }
        t += 50; r = l.tick(t);
    }
    return l.result;
}
const R = v('AUS', 'OFF_MAB'), P = v('EIN', 'ON_MAB_MODE_3'), L = v('EIN', 'ON_MAB_MODE_1');
const good = learnCar({ rest: R, pull: P, latch: L });
ok(good.ok && good.pick.key === MAIN && good.pick.pulls.join() === '"ON_MAB_MODE_3"' && good.pick.beam, 'Einlernen: findet das Feld, das trennt');
ok(learnCar({ first: v('AUS'), rest: R, pull: P, latch: L }).ok, 'Einlernen: das Signal kommt erst beim ersten Ziehen');
ok(learnCar({ rest: R, pull: L, latch: L }).why === 'same', 'Einlernen: beides gleich gemeldet: sagt es');
ok(learnCar({ rest: R, pull: P, latch: L, via: P }).why === 'same', 'Einlernen: Zieh-Wert auf dem Weg zum Dauerfernlicht: abgelehnt');
ok(learnCar({ rest: R, pull: R, latch: L }).why === 'pull', 'Einlernen: nicht gezogen: sagt es');
ok(learnCar({ rest: R, pull: P, latch: R }).why === 'latch', 'Einlernen: Dauerfernlicht fehlt: sagt es (ein Zaehler taeuscht nicht)');
const day = learnCar({ rest: R, pull: v('EIN', 'ON_MAB_MODE_4') }, good.pick);
ok(day.ok && day.pick.pulls.length === 2, 'Tagfahrlicht: zweiter Zieh-Wert');
ok(learnCar({ rest: R, pull: L }, good.pick).why === 'day', 'Tagfahrlicht: wie Dauerfernlicht gemeldet: abgelehnt');
const s = new Stalk(good.pick), st = (x) => { s.update(x); return s.state(); };
ok(st(v('AUS')) === 'rest' && st(P) === 'pull' && st(L) === 'latch' && st(v('EIN', 'NEU')) === 'latch' && st(R) === 'rest', 'Hebel: Ruhe, gezogen, Dauerfernlicht, unbekannt = nicht gezogen');
s.update(P); ok(st(v('AUS')) === 'rest', 'Hebel: Signale uneinig: nicht gezogen');
const x = new Stalk(null); x.update({ [BEAM]: 'AUS', [MAIN]: 'ON_MAB_MODE_3' }); ok(x.state() === 'on', 'Auto, das nur das zweite Signal schaltet');
ok(pickOf({ key: 'a', pull: '1' }) === null && pickOf(null) === null && pickOf(good.pick) === good.pick, 'altes oder kaputtes Gelerntes wird verworfen');
ok(clearOf(0) === 80 && clearOf(200) === 260 && clearOf(700) === null, 'Nachlauf aus der Messung');
ok(holdOf(120, [130, 140, 130, 150]).misses === 1 && holdOf(120, [130, null, 130, 150]).misses === 2 && holdOf(120, [null, null, null, 1]) === null && holdOf(120, [400, 420, 410, 400]).clear === 480 && holdOf(120, [130]) === null, 'Halten aus der Messung');
console.log(n - bad + ' von ' + n + ' ok'); process.exit(bad ? 1 : 0);
