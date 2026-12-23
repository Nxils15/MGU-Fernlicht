'use strict';
/* node test/app.js - die ganze App (Hintergrund) gegen verschiedene nachgebildete Autos, in virtueller Zeit. */
const { car, pass, ok, done, HIGH, FOG } = require('./car.js');
const lastOff = (c) => c.lit.reduce((m, l) => Math.max(m, l.off), 0);
const other = (c) => c.sent.filter((x) => x.sid === 0x2E && [HIGH, FOG].indexOf(x.d[3]) < 0).length;

(async () => {
    /* --- verschiedene Autos: einlernen, dann auf die Strecke --- */
    const cars = [
        ['h\u00e4lt das Fernlicht beim Ziehen, 80 ms', { solid: true, lag: 80 }], ['150 ms Verz\u00f6gerung', { solid: true, lag: 150 }],
        ['200 ms', { solid: true, lag: 200 }], ['300 ms', { solid: true, lag: 300 }], ['400 ms', { solid: true, lag: 400 }],
        ['Fernlicht f\u00e4llt nach jedem Blitz 200 ms ab', { solid: 200, lag: 100 }], ['f\u00e4llt 450 ms ab', { solid: 450, lag: 100 }],
        ['zweites Signal meldet sich erst beim ersten Ziehen', { quiet: true }], ['schnelle Verbindung', { rtt: 60 }], ['langsame Verbindung', { rtt: 350 }],
        ['jede 7. Antwort geht verloren', { lose: 7 }], ['keine Nebler', { noFog: true }]];
    for (const [name, o] of cars) {
        const c = car(o), b = await c.start(); await pass(3000);
        b.wizard(false); const r = await c.follow();
        const good = r.ok && r.ask; ok(good, name + ': eingelernt (Nachlauf ' + b.known.clear + ' ms, Pausen ' + b.known.misses + ')' + (good ? '' : ' ' + r.lines.join(' ')));
        if (!good) continue;
        b.answer('yes'); b.setTrack(true); await pass(1000);
        const t0 = c.now(); c.set('pull'); await pass(4000); const n = c.flashes(t0), blink = c.blinks(t0 + 700, t0 + 4000), t1 = c.now(); c.set('rest'); await pass(12000);
        const after = Math.max(0, lastOff(c) - t1);
        ok(n >= 4 && after <= 1400 && !b.flasher.running, '     4 s gezogen: ' + n + ' Blitze (sichtbar ' + blink + '), Licht aus ' + after + ' ms nach dem Loslassen');
        const k = c.lit.length; c.set('latch'); await pass(4000); c.set('rest'); await pass(1000);
        ok(c.lit.length === k, '     Dauerfernlicht: kein Blitz');
        ok(other(c) === 0, '     nur Fernlicht und Nebellicht vorn angesteuert');
    }

    /* --- im Betrieb --- */
    const c = car({}), b = await c.start(); await pass(3000);
    const r0 = c.reads; await pass(60000); ok(c.reads - r0 === 0 && !c.sent.some((x) => x.sid === 0x2E), 'Streckenmodus aus: fragt nicht st\u00e4ndig ab und sendet nichts');
    c.set('pull'); await pass(2000); c.set('rest'); await pass(500); ok(c.lit.length === 0, 'nicht eingelernt: Lichthupe normal');
    b.setTrack(true); ok(!b.st.track, 'nicht eingelernt: Streckenmodus l\u00e4sst sich im Modus Halten nicht einschalten');
    b.wizard(false); await c.follow(); b.answer('yes'); let k = c.lit.length;
    c.set('pull'); await pass(2000); c.set('rest'); await pass(500); ok(c.lit.length === k, 'eingelernt, aber Streckenmodus aus: Lichthupe normal');
    b.setTrack(true); await pass(500);
    let t = c.now(); c.set('pull'); await pass(1500); c.set('rest'); await pass(350); c.set('pull'); await pass(3000); const n2 = c.flashes(t + 2300); c.set('rest'); await pass(3000);
    ok(n2 >= 2, 'kurz losgelassen und gleich wieder gezogen: blitzt weiter (' + n2 + ')');
    t = c.now(); c.set('pull'); await pass(20000); const off = lastOff(c) - t; k = c.lit.length; ok(off > 9000 && off < 11500, 'Hebel klemmt: Schluss nach ' + (off / 1000).toFixed(1) + ' s'); await pass(5000); ok(c.lit.length === k, '     und f\u00e4ngt nicht von selbst wieder an'); c.set('rest'); await pass(1000);
    c.set('pull'); await pass(1500); c.dead = true; t = c.now(); await pass(5000); ok(c.flashes(t - 1500) > 0 && lastOff(c) - t < 1500, 'Hebelsignal f\u00e4llt aus: Schluss nach ' + (lastOff(c) - t) + ' ms (' + c.flashes(t - 1500) + ' Blitze vorher)'); c.dead = false; c.set('rest'); await pass(1000);
    // eine Meldung "losgelassen" des zweiten Signals geht verloren
    c.set('pull'); await pass(1500); c.mute = true; t = c.now(); c.set('rest'); await pass(5000); ok(c.flashes(t - 1500) > 0 && lastOff(c) - t < 1400, 'Meldung \u00fcber das Loslassen verpasst: Schluss nach ' + Math.max(0, lastOff(c) - t) + ' ms'); c.mute = false;
    await pass(300000); c.set('pull'); await pass(1000); c.panic(true, 'x'); t = c.now(); await pass(3000); ok(c.flashes(t - 1000) > 0 && !b.st.track && lastOff(c) - t < 700, 'Stop all: sofort aus'); c.panic(false); c.set('rest'); await pass(500);
    b.setTrack(true); c.cond(2); await pass(100); ok(!b.st.track, 'Auto verlassen: Streckenmodus aus'); c.cond(10); await pass(100);
    // Neustart: gelernt bleibt, Streckenmodus nicht, der erste Zug zaehlt (auch wenn das zweite Signal noch nie etwas meldete)
    const c2 = car({ dir: c.dir, quiet: true, settings: c.vals }), b2 = await c2.start(); await pass(3000);
    ok(!b2.st.track && b2.usable(), 'Neustart: Streckenmodus aus, Gelerntes noch da'); b2.setTrack(true); await pass(500); t = c2.now(); c2.set('pull'); await pass(3000); ok(c2.flashes(t) >= 3, 'Neustart: schon der erste Zug blitzt'); c2.set('rest'); await pass(3000);
    // Tagfahrlicht: das Auto meldet Ziehen anders
    c2.o.day = true; t = c2.now(); c2.set('pull'); await pass(2500); ok(c2.flashes(t) === 0, 'Tagfahrlicht, noch nicht gelernt: blitzt nicht'); c2.set('rest'); await pass(500);
    b2.wizard(true); let r = await c2.follow(); ok(r.ok && b2.known.pick.pulls.length === 2, 'Tagfahrlicht dazugelernt'); b2.setTrack(true); await pass(500);
    t = c2.now(); c2.set('pull'); await pass(2500); ok(c2.flashes(t) >= 2, 'Tagfahrlicht: blitzt'); c2.set('rest'); await pass(1500); c2.o.day = false; t = c2.now(); c2.set('pull'); await pass(2500); ok(c2.flashes(t) >= 2, 'mit Abblendlicht weiter auch'); c2.set('rest'); await pass(1500);

    /* --- nur Nebler, waehrend das Auto das Fernlicht haelt --- */
    b2.answer('fog'); await pass(500); t = c2.now(); c2.set('pull'); await pass(4000); const fo = c2.flashes(t, FOG); ok(c2.flashes(t) === 0 && fo >= 8, 'nur Nebler: ' + fo + ' Blitze in 4 s, kein eigenes Fernlicht'); t = c2.now(); c2.set('rest'); await pass(3000); ok(lastOff(c2) - t < 700, '     aus ' + Math.max(0, lastOff(c2) - t) + ' ms nach dem Loslassen');

    /* --- Antippen --- */
    b2.answer('tap'); await pass(500); t = c2.now(); c2.set('pull'); await pass(300); c2.set('rest'); await pass(6000); ok(c2.flashes(t) === 4 && c2.blinks(t + 400, c2.now()) === 4, 'Antippen: genau 4 sichtbare Blitze');
    c2.vals.salvo = '10'; t = c2.now(); c2.set('pull'); await pass(300); c2.set('rest'); await pass(1500); c2.set('latch'); const t3 = c2.now(); await pass(5000); ok(c2.flashes(t) < 6 && c2.sent.filter((x) => x.sid === 0x2E && x.t > t3 + 900).length === 0, 'Antippen, dann Dauerfernlicht: h\u00f6rt auf und l\u00e4sst es in Ruhe'); c2.set('rest'); await pass(1000);
    t = c2.now(); c2.set('pull'); await pass(1500); c2.set('rest'); await pass(3000); ok(c2.flashes(t) === 0, 'l\u00e4nger gezogen: normale Lichthupe');

    /* --- was schiefgehen kann --- */
    let t0b, x = car({ same: true }), y = await x.start(); await pass(3000); y.wizard(false); r = await x.follow(); ok(!r.ok && x.vals.trigger === 'tap' && y.usable(), 'Auto meldet beides gleich: stellt auf Antippen'); y.setTrack(true); await pass(500); t = x.now(); x.set('pull'); await pass(300); x.set('rest'); await pass(5000); ok(x.flashes(t) === 4, '     und das blitzt'); t = x.now(); x.set('latch'); await pass(4000); ok(x.flashes(t) === 0, '     Dauerfernlicht nicht'); x.set('rest');
    x = car({ solid: 2000 }); y = await x.start(); await pass(3000); y.wizard(false); r = await x.follow(); ok(!r.ok && /nicht zu erkennen/.test(r.lines[0]) , 'Hebel beim Blitzen nie zu sehen: sagt es (' + r.lines[0] + ')');
    x = car({ lag: 600 }); y = await x.start(); await pass(3000); y.wizard(false); r = await x.follow(); ok(!r.ok && x.vals.trigger === 'tap', 'Signal h\u00e4ngt 600 ms nach: stellt auf Antippen'); y.setTrack(true); await pass(500); t = x.now(); x.set('pull'); await pass(300); x.set('rest'); await pass(6000); ok(x.flashes(t) === 4, '     und das blitzt genau 4 Mal');
    x = car({}); y = await x.start(); await pass(3000); y.wizard(false); r = await x.follow({ lazy: /ZIEHEN und HALTEN$/ }); ok(!r.ok && /kein Lichtsignal/.test(r.lines[0]), 'nicht gezogen: sagt es');
    y.wizard(false); r = await x.follow({ lazy: /VORN/ }); ok(!r.ok && /Dauerfernlicht wurde nicht/.test(r.lines[0]), 'Dauerfernlicht nicht eingeschaltet: sagt es');
    y.wizard(false); await pass(3000); x.speed(20); await pass(500); ok(!y.st.wizard && /Stand/.test(y.st.learned.lines[0]), 'losgefahren: Einlernen bricht ab'); x.speed(0); await pass(100);
    y.wizard(false); await pass(3000); y.cancel(); await pass(500); ok(!y.st.wizard && /Abgebrochen/.test(y.st.learned.lines[0]), 'Abbrechen');
    x = car({ noSession: true }); y = await x.start(); await pass(3000); y.test(); await pass(2000); ok(x.lit.length === 0 && /abgelehnt/.test(y.flasher.last.why), 'BDC lehnt die Sitzung ab: nichts blitzt, Grund genannt');
    x = car({ bdc: [0x62, 0xD5, 0x42, 1, 2] }); y = await x.start(); await pass(3000); y.test(); await pass(1000); ok(!y.flasher.at && x.lit.length === 0, 'unbekannter BDC: nichts wird angesteuert');
    x = car({ late: 15000 }); y = await x.start(); await pass(20000); ok(!!y.flasher.at, 'Diagnoseverbindung kommt erst 15 s nach dem Start: wird gefunden');
    x = car({ fog22: 1e6 }); x.o.fog22 = x.now() + 6000; y = await x.start(); await pass(3000); y.test(); await pass(5000); const f0 = x.flashes(0, FOG); await pass(5000); y.test(); await pass(5000); ok(f0 === 0 && x.flashes(0, FOG) === 6 && !y.flasher.noFog, 'Nebler kurz abgelehnt: beim n\u00e4chsten Mal wieder dabei');

    /* --- NRC 22: das Auto erlaubt es gerade nicht --- */
    const ready = async (o2) => { const k2 = car(Object.assign({}, o2, { high22: 0 })), z = await k2.start(); await pass(3000); z.wizard(false); await k2.follow(); z.answer('yes'); z.setTrack(true); await pass(500); return [k2, z]; };
    [x, y] = await ready({}); x.cond(10); x.o.high22 = 'immer'; t = x.now(); x.set('pull'); await pass(4000); let f2 = x.flashes(t, FOG); t0b = x.now(); x.set('rest'); await pass(3000);
    ok(x.flashes(t) === 0 && f2 >= 6, 'Fernlicht dauerhaft abgelehnt: die Nebler blitzen allein weiter (' + f2 + ' in 4 s)'); ok(lastOff(x) - t0b < 700 && !y.flasher.running, '     und h\u00f6ren ' + Math.max(0, lastOff(x) - t0b) + ' ms nach dem Loslassen auf');
    ok(/Fernlicht abgelehnt/.test(y.flasher.last.note) && /Abblendlicht/.test(y.hint()), '     die App sagt, was los ist'); ok(x.log.some((l) => /dabei: 0 km\/h, Zustand fahrbereit \(10\)/.test(l)) && y.flasher.report.length > 0, '     Zustand des Autos und die anderen Lampenwege stehen im Protokoll');
    ok(other(x) === 0, '     dabei nur Fernlicht und Nebler angesteuert, sonst nur gelesen'); x.cond(7); await pass(100); ok(/Motor ist aus/.test(y.hint()), '     Z\u00fcndung an, Motor aus: Hinweis, ihn zu starten');
    x.o.high22 = 0; await pass(6000); t = x.now(); x.set('pull'); await pass(3000); ok(x.flashes(t) >= 3, '     erlaubt es das Auto wieder, blitzt das Fernlicht wieder'); x.set('rest'); await pass(2000);
    [x, y] = await ready({}); x.o.high22 = 'sitzung'; x.opens = 0; x.fresh = false; t = x.now(); x.set('pull'); await pass(3000); ok(x.flashes(t) >= 3 && !y.flasher.last.note, 'nur die Sitzung war weg: neu ge\u00f6ffnet, Fernlicht blitzt (' + x.flashes(t) + ')'); x.set('rest'); await pass(2000);
    [x, y] = await ready({ noFog: true }); x.o.high22 = 'immer'; t = x.now(); x.set('pull'); await pass(3000); ok(x.flashes(t) === 0 && y.flasher.last.why === 'Fernlicht abgelehnt (NRC 22)' && x.sent.filter((q) => q.sid === 0x2E && q.t > t).length <= 6, 'ohne Nebler: h\u00f6rt sofort auf, statt weiterzusenden'); x.set('rest'); await pass(1000);
    x = car({ noSession: 1 }); y = await x.start(); await pass(3000); y.test(); await pass(4000); ok(x.flashes(0) === 6, 'Sitzung einmal abgelehnt: beim zweiten Versuch blitzt es');
    x = car({ high22: 'immer' }); y = await x.start(); await pass(3000); y.wizard(false); r = await x.follow(); ok(!r.ok && /NRC 22/.test(r.lines[0]), 'Einlernen mit abgelehntem Fernlicht: nennt den Grund (' + r.lines[0] + ')');
    /* --- im Stand geht es, beim Fahren lehnt der BDC ab (F40 118i) --- */
    for (const how of ['licht', 'sitzung']) {
        [x, y] = await ready({ stand: how }); x.cond(10); t = x.now(); x.set('pull'); await pass(3000); ok(x.flashes(t) >= 3 && !y.hint(), 'im Stand blitzt es, abgelehnt wird beim Fahren (' + how + ')'); x.set('rest'); await pass(2000);
        x.speed(60); await pass(100); t = x.now(); x.set('pull'); await pass(3000); x.set('rest'); await pass(1500); ok(x.flashes(t) === 0 && x.flashes(t, FOG) === 0 && y.st.standOnly && /nur im Stand/.test(y.hint()) && y.flasher.refusal.kmh === 60, '     bei 60 km/h abgelehnt: die App nennt den Grund');
        t = x.now(); for (let k = 0; k < 5; k++) { x.set('pull'); await pass(800); x.set('rest'); await pass(800); } ok(!x.sent.some((q) => q.t > t && q.sid !== 0x22), '     danach beim Fahren: nichts mehr gesendet, normale Lichthupe');
        x.speed(0); await pass(1000); t = x.now(); x.set('pull'); await pass(3000); ok(x.flashes(t) >= 3, '     wieder im Stand: blitzt'); x.set('rest'); await pass(1000);
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
