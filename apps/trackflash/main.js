'use strict';
/**
 * Track Flash - Lichthupe ziehen und halten: Fernlicht und Nebellicht blitzen; loslassen: aus. Dauerfernlicht bleibt
 * normales Dauerfernlicht. Nur fuer Rennstrecke und Privatgelaende.
 *
 * Der Streckenmodus wird nie gespeichert: nach jedem Start der Headunit und nach dem Verlassen des Autos ist er aus,
 * und die Lichthupe ist wieder eine normale Lichthupe. Ist er aus, sendet die App nichts und fragt den Hebel nicht ab.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Diag } = require('./kit/diag');
const Parked = require('./kit/parked');
const { watchCondition, isParked } = require('./kit/condition');
const { Stalk, Learn, Trigger, flatten, pickOf } = require('./stalk');
const { Flasher, clearOf, holdOf, CLEAR_MS } = require('./flasher');
const { Heads, pickChannel, sameRest, roadOf, lit: lampOn } = require('./heads');

const W = 1600, H = 520;
const TABS = ['Strecke', 'Einlernen', 'Diagnose'];
const GREEN = '#2fd27a';
const POLL_MS = 100;
const LIGHTS = 'Vehicle2.statusLightStatus', LAMPS = 'Light.LampExterior2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Gelerntes: { pick, clear, misses }, dazu road (heads.js: der Weg fuer die Fahrt); alles fehlt, solange nicht eingelernt ist. */
function load(file) {
    try {
        const x = JSON.parse(fs.readFileSync(file, 'utf8'));
        const num = (v, lo, hi) => (typeof v === 'number' && v >= lo && v <= hi ? v : null);
        return { pick: pickOf(x.pick), clear: num(x.clear, 50, 1000), misses: num(x.misses, 1, 3), road: roadOf(x.road) };
    } catch (e) { return { pick: null, clear: null, misses: null, road: null }; }
}

async function background(bg) {
    const { settings, signals, log } = bg;
    const diag = await new Diag(signals, log).init();
    diag.quiet = true; diag.busyLog = false;
    const parked = Parked.watch(bg, log);
    const file = bg.dataDir ? path.join(bg.dataDir, 'hebel.json') : null;
    const known = file ? load(file) : { pick: null, clear: null, misses: null, road: null };
    const save = () => { try { if (file) fs.writeFileSync(file, JSON.stringify(known)); } catch (e) { log.warn('trackflash: nicht gespeichert: ' + e); } };

    // wizard: { step, of, text, left() } solange eingelernt wird; learned: { ok, lines, ask } danach
    const st = { track: false, away: false, panic: false, learn: null, wizard: null, learned: null, view: null };
    const mode = () => settings.get('trigger') || 'hold';
    const stalk = new Stalk(known.pick), trigger = new Trigger(mode());
    const allowed = () => (st.panic ? 'Stop all' : st.away ? 'niemand im Auto' : null);
    const flasher = new Flasher({ diag, log, allowed }), heads = new Heads(flasher);
    const useKnown = () => { stalk.pick = known.pick; flasher.clearMs = known.clear || CLEAR_MS; flasher.misses = known.misses || 1; heads.road = known.road; };
    useKnown();
    // abgelehnt: was das Auto gerade meldet, gehoert ins Protokoll; einmal nachsehen, was es sonst zu den Lampen sagt
    let asked = false;
    flasher.on('refused', (r) => {
        r.kmh = parked.moving() ? Math.round(parked.speed()) : 0;
        log.info('trackflash: dabei: ' + r.kmh + ' km/h, Zustand ' + stateName(st.cond) + ', ' + JSON.stringify(stalk.values).slice(0, 900));
        if (asked) return;
        asked = true;
        const look = () => { if (flasher.running || st.wizard) setTimeout(look, 1000); else if (parked.moving() || allowed()) asked = false; else flasher.survey('nach der Ablehnung').catch(() => {}); };
        setTimeout(look, 1500);
    });
    /** Was der Fahrer bei NRC 22 tun kann; null, wenn zuletzt nichts abgelehnt wurde. */
    const hint = () => {
        const r = flasher.refusal;
        if (heads.bad) return heads.bad + ': Headunit neu starten.';
        if (st.standOnly && !known.road) return 'Beim Fahren abgelehnt (NRC 22). Seite Einlernen: "F\u00fcr die Fahrt einrichten".';
        if (st.standOnly) return null;
        if (!r || r.nrc !== 'NRC 22' || Date.now() - r.at > 600000) return null;
        return st.cond !== undefined && st.cond < 10 ? 'NRC 22: Dein Auto erlaubt es gerade nicht. Der Motor ist aus: erst starten.'
            : 'NRC 22: Dein Auto erlaubt es gerade nicht. Abblendlicht an, Fernlichtassistent aus?';
    };
    const listeners = [];
    const changed = () => listeners.forEach((f) => f());
    flasher.on('change', changed);

    /* ---------- der Hebel ---------- */
    let proxy = null, reading = null;
    /** Das Lichtsignal jetzt abfragen (immer nur eine Abfrage zugleich); gilt ab dem Zeitpunkt der Frage. */
    const read = () => {
        if (reading) return reading;
        if (!proxy) return wait(50);
        const at = Date.now();
        reading = new Promise((resolve) => {
            const done = () => { reading = null; resolve(); };
            const late = setTimeout(done, 500);
            setImmediate(() => {
                let p;
                try { p = Promise.resolve(proxy.getValue('statusLightStatus', 400)); } catch (e) { p = Promise.reject(e); }
                p.then((v) => { if (v) onValues(flatten(LIGHTS, v), at); }).catch(() => {}).then(() => { clearTimeout(late); done(); });
            });
        });
        return reading;
    };
    const lever = { read, state: () => stalk.state(), at: () => stalk.lastRead };

    const go = (o) => flasher.run(Object.assign({ lights: settings.get('lights') || 'together', flashMs: +settings.get('flashMs') || 80, lever }, o))
        .then((r) => {
            const no = flasher.refusal;
            // waehrend der Fahrt abgelehnt und gar nichts geblitzt: bis zum Neustart der Headunit nicht mehr versuchen
            if (r && !r.n && no && no.nrc === 'NRC 22' && no.kmh > 0 && Date.now() - no.at < 5000 && !st.standOnly) { st.standOnly = true; log.info('trackflash: das Auto erlaubt es nur im Stand (abgelehnt bei ' + no.kmh + ' km/h)'); changed(); }
            return r;
        })
        .catch((e) => { log.warn('trackflash: ' + (e && e.stack || e)); return null; });
    const usable = () => (mode() === 'hold' ? !!stalk.pick && !!known.misses : true);
    /** Blitzen, solange gezogen ist. Schnell losgelassen und wieder gezogen (oder kurz nicht erkannt): gleich weiter. */
    const holdRun = async () => {
        for (;;) {
            const r = await go({ hold: true });
            if (!r || r.why !== 'losgelassen' || !st.track) return;
            await read();
            const s = stalk.state();
            if (!(s === 'pull' || (s === 'on' && !stalk.pick)) || !st.track || flasher.running) return;
        }
    };
    /** Waehrend der Fahrt: direkt ueber die Scheinwerfer. */
    const roadRun = async (what) => {
        const o = { lever, alternate: settings.get('lights') === 'alternate' };
        if (what === 'salvo') { await heads.run(Object.assign(o, { count: +settings.get('salvo') || 4 })); return; }
        if (known.road.hold) {
            // schnell losgelassen und wieder gezogen: gleich weiter
            for (let r; ;) { r = await heads.run(Object.assign(o, { hold: true })); if (!r || r.why !== 'losgelassen' || !st.track || flasher.running || stalk.state() !== 'pull') return; }
        }
        // beim gehaltenen Hebel geht es nicht: nach dem Loslassen eine Salve
        const to = Date.now() + 3000;
        while (stalk.state() !== 'rest' && Date.now() < to) await wait(50);
        if (stalk.state() === 'rest' && st.track) await heads.run(Object.assign(o, { count: +settings.get('salvo') || 4 }));
    };
    const onValues = (v, at) => {
        const t = Date.now();
        stalk.update(v, at);
        if (st.learn) st.learn.values(v, t);
        // beim Einlernen, waehrend eigener Blitze und kurz danach ist nichts davon ein Zug des Fahrers
        if (st.wizard || flasher.running || (flasher.endedAt !== null && t - flasher.endedAt < 150)) { trigger.reset(t); return; }
        const what = trigger.feed(stalk.state(), t);
        if (!what || !st.track || !usable()) return;
        if (known.road && parked.moving()) { roadRun(what).catch((e) => log.warn('trackflash: ' + (e && e.stack || e))); return; }
        // das Auto lehnt es beim Fahren ab: nichts senden, der Hebel ist eine normale Lichthupe
        if (st.standOnly && parked.moving()) return;
        if (what === 'salvo') go({ count: +settings.get('salvo') || 4, abort: !!known.clear });
        else holdRun();
    };
    // ohne "poll" des Kits: abgefragt wird nur, wenn es jemand braucht (sonst liefe das den ganzen Tag, 10 Mal pro Sekunde)
    Promise.resolve(signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
        statusLightStatus: (v) => onValues(flatten(LIGHTS, v)),
    }, log)).then((r) => { proxy = r && r.proxy || null; if (r && r.error) log.warn('trackflash: Hebel: ' + r.error); })
        .catch((e) => log.warn('trackflash: Hebel: ' + (e && e.message || e)));
    Promise.resolve(signals.watch('de.bmw.body.Light', '1', {
        LampExterior2: (v) => onValues(flatten(LAMPS, v)),
    }, log)).catch((e) => log.warn('trackflash: Licht: ' + (e && e.message || e)));
    setInterval(() => { if (st.track || st.wizard || (st.view && st.view() === 2)) read(); }, POLL_MS);

    /* ---------- Licht suchen, an und aus ---------- */
    let again = null, tries = 0;
    const find = async () => {
        clearTimeout(again); again = null;
        await flasher.find().catch((e) => log.warn('trackflash: ' + e));
        // keine Antwort beim Start heisst nicht "gibt es nicht": nach 1, 2, 4, 8 min noch einmal
        if (flasher.at) tries = 0;
        else if (flasher.unanswered && tries < 4) again = setTimeout(() => { if (!st.away) find(); }, 60000 * Math.pow(2, tries++));
    };
    const setTrack = (on) => {
        if (on && (!usable() || st.wizard || allowed())) return;
        if (st.track === !!on) return;
        st.track = !!on; trigger.reset(Date.now());
        if (!on) flasher.stop('Streckenmodus aus');
        else if (!flasher.at) find();
        log.info('trackflash: Streckenmodus ' + (on ? 'an' : 'aus')); changed();
    };
    watchCondition(signals, log, (n) => {
        st.cond = n;
        const away = isParked(n);
        if (away === st.away) return;
        st.away = away;
        if (away) { setTrack(false); flasher.stop('niemand im Auto'); } else if (!flasher.at) { tries = 0; find(); }
    });
    if (bg.onPanic) bg.onPanic((on) => { st.panic = !!on; if (on) { flasher.stop('Stop all'); setTrack(false); } changed(); });
    settings.onChange((k) => { if (k === 'trigger') { flasher.stop(); trigger.mode = mode(); trigger.reset(Date.now()); if (!usable()) setTrack(false); } changed(); });

    /* ---------- Einlernen ---------- */
    let cancel = false;
    const stopWhy = () => (cancel ? 'Abgebrochen.' : parked.moving() ? 'Einlernen geht nur im Stand.' : allowed() ? 'Abgebrochen: ' + allowed() : null);
    const say = (step, of, text, ms) => { const to = Date.now() + ms; st.wizard = { step, of, text, ms, left: () => Math.max(0, to - Date.now()) }; changed(); };
    /** Einen Schritt lang warten; wirft, wenn abgebrochen wird. */
    const hold = async (ms) => { const to = Date.now() + ms; while (Date.now() < to) { if (stopWhy()) throw new Error(stopWhy()); await wait(50); } };

    async function wizard(day) {
        if (st.wizard || flasher.running) return;
        if (parked.moving()) { st.learned = { ok: false, lines: ['Einlernen geht nur im Stand.'] }; changed(); return; }
        setTrack(false);
        cancel = false; st.learned = null;
        const of = day ? 3 : 7;
        say(1, of, 'Gleich geht es los', 1500);
        try {
            await hold(1500);
            // was die Scheinwerfer sagen: nur gelesen, fuers Protokoll
            let heads = [];
            const survey = day ? null : flasher.survey('Ruhe').then((l) => { heads = l; }).catch(() => {});
            const l = st.learn = new Learn(Date.now(), stalk.values, day ? known.pick : null);
            let step = -1, asked = false;
            for (;;) {
                if (stopWhy()) throw new Error(stopWhy());
                if (l.step !== step) { step = l.step; asked = false; say(step + 1, of, l.phase.text, l.phase.ms); }
                if (!asked && l.phase.id === 'latch' && l.settled(Date.now()) && heads.length) { asked = true; flasher.survey('Dauerfernlicht', heads).catch(() => {}); }
                if (l.tick(Date.now())) break;
                await wait(50);
            }
            st.learn = null;
            const r = l.result;
            log.info('trackflash: eingelernt: ' + JSON.stringify(r));
            if (!r.ok && r.why !== 'same') { st.learned = { ok: false, lines: WHY[r.why] }; return; }
            if (day) { known.pick = r.pick; useKnown(); save(); st.learned = { ok: true, lines: ['Gelernt. Halten funktioniert jetzt auch bei diesem Licht.'] }; return; }
            known.pick = r.ok ? r.pick : null; known.misses = null; known.clear = null; useKnown(); save();
            if (survey) await survey;
            if (!flasher.at) { st.learned = { ok: false, lines: ['Der Hebel ist gelernt, aber: ' + flasher.found + '.', 'Seite Diagnose: "Licht neu suchen", dann neu einlernen.'] }; return; }
            // 6: ohne Hebel blitzen und messen, wie lange das Hebelsignal den eigenen Blitzen folgt
            say(6, of, 'H\u00e4nde weg: es blitzt', 9000);
            await hold(2000);
            const e = await go({ count: 4, measure: 'echo', lights: 'high' });
            if (stopWhy()) throw new Error(stopWhy());
            if (!e || e.n < 4) { st.learned = { ok: false, lines: ['Blitzen ging nicht: ' + (e ? e.why : 'Fehler') + '.', 'Mach ein Foto der Seite Diagnose.'] }; return; }
            known.clear = clearOf(e.echo); useKnown(); save();
            if (!r.ok) { st.learned = { ok: false, lines: WHY.same, use: 'tap' }; return; }
            if (!known.clear) { st.learned = { ok: false, lines: ['Das Hebelsignal h\u00e4ngt zu lange nach (' + e.echo + ' ms). Halten geht so nicht.', 'Nimm "Antippen".'], use: 'tap' }; return; }
            // 7: mit gehaltenem Hebel blitzen: ist er in den Pausen zu sehen?
            say(7, of, 'ZIEHEN und HALTEN, bis es aufh\u00f6rt', 10000);
            const from = Date.now();
            while (stalk.state() !== 'pull' && Date.now() - from < 6000) await hold(50);
            if (stalk.state() !== 'pull') { st.learned = { ok: false, lines: ['Der Hebel wurde nicht gezogen.', 'Bitte noch einmal einlernen.'] }; return; }
            await hold(500);
            const h = await go({ count: 8, measure: 'hold' });
            // noch gezogen? (ohne eigene Blitze ist das Signal eindeutig)
            for (let i = 0; i < 25 && (i < 8 || stalk.state() !== 'pull'); i++) { await hold(100); await read(); }
            if (stalk.state() !== 'pull') { st.learned = { ok: false, lines: ['Der Hebel wurde zu fr\u00fch losgelassen.', 'Noch einmal einlernen und halten, bis die Anzeige wechselt.'] }; return; }
            const m = h ? holdOf(known.clear, h.seen) : null;
            known.misses = m ? m.misses : null; if (m) known.clear = m.clear; useKnown(); save();
            st.learned = !known.misses ? { ok: false, lines: ['Beim Blitzen ist der gehaltene Hebel nicht zu erkennen.', 'Halten geht bei deinem Auto so nicht. Nimm "Antippen".'], use: 'tap' }
                : { ok: true, ask: true, lines: ['Hat das FERNLICHT gerade geblitzt, w\u00e4hrend du gezogen hast?', 'Oder blieb es durchgehend an?'] };
        } catch (err) {
            flasher.stop('abgebrochen');
            st.learned = { ok: false, lines: [String(err && err.message || err)] };
        } finally {
            st.learn = null; st.wizard = null; trigger.reset(Date.now());
            if (st.learned && st.learned.use) settings.set('trigger', st.learned.use);
            changed();
        }
    }
    /**
     * Fuer die Fahrt einrichten (heads.js), im Stand: am Scheinwerfer ablesen, welcher Kanal beim Ziehen angeht, ob er
     * sich beim gehaltenen Hebel dunkel stellen laesst, und ob das Abblendlicht dabei unveraendert bleibt.
     */
    async function wizardRoad() {
        if (st.wizard || flasher.running) return;
        if (parked.moving()) { st.learned = { ok: false, lines: ['Einrichten geht nur im Stand.'] }; changed(); return; }
        setTrack(false);
        cancel = false; st.learned = null; heads.bad = null;
        const of = 4, no = (a, b) => { st.learned = { ok: false, lines: b ? [a, b] : [a] }; };
        let open = false;
        const back = async () => { if (!open) return true; open = false; return heads.release(); };
        const pulled = async (ms) => { const to = Date.now() + ms; while (stalk.state() !== 'pull' && Date.now() < to) { await read(); await hold(50); } return stalk.state() === 'pull'; };
        const resting = async (ms) => { const to = Date.now() + ms; while (stalk.state() !== 'rest' && Date.now() < to) { await read(); await hold(50); } return stalk.state() === 'rest'; };
        say(1, of, 'Hebel LOSLASSEN', 4000);
        try {
            await hold(1500);
            if (!(await resting(4000))) return no('Der Hebel ist nicht in Ruhe.', 'Dauerfernlicht aus, dann noch einmal.');
            const rest = await heads.read('Ruhe');
            if (!rest) return no('Deine Scheinwerfer antworten nicht wie erwartet. Die Fahrt geht damit nicht.', 'Schick ein Foto der Seite Diagnose.');
            if (!rest.every((s) => s.some(lampOn))) return no('Das Abblendlicht ist aus.', 'Bitte einschalten: Die App pr\u00fcft, dass es beim Blitzen an bleibt.');
            say(2, of, 'ZIEHEN und HALTEN, bis die Anzeige wechselt', 12000);
            if (!(await pulled(7000))) return no('Der Hebel wurde nicht gezogen.', 'Bitte noch einmal.');
            await hold(700);
            const pull = await heads.read('gezogen'), w = pull && pickChannel(rest, pull);
            if (stalk.state() !== 'pull') return no('Der Hebel wurde zu fr\u00fch losgelassen.', 'Bitte noch einmal.');
            if (!w) return no('Der Fernlicht-Kanal war nicht eindeutig zu finden.', 'Schick ein Foto der Seite Diagnose.');
            log.info('trackflash: Fernlicht-Kanal ' + w.ch + ', PWM ' + w.pwm.join('/'));
            // gehaltener Hebel: dunkel stellen und zurueck, dabei mitlesen
            let refused = null, dark = null, bright = null, seen = true;
            open = true;
            for (const a of [0x43, 0x44]) refused = refused || await heads.session(a);
            for (const k of [0, 1]) { if (!refused) { const r = await heads.set(k, 0, w); if (r !== true) refused = r || 'keine Antwort'; } }
            if (!refused) { dark = await heads.read('dunkel gestellt'); await read(); seen = seen && stalk.state() === 'pull'; }
            for (const k of [0, 1]) { if (!refused) { const r = await heads.set(k, 1, w); if (r !== true) refused = r || 'keine Antwort'; } }
            if (!refused) { bright = await heads.read('hell gestellt'); await read(); seen = seen && stalk.state() === 'pull'; }
            const given = await back();
            if (refused) return no('Die Scheinwerfer lehnen ab: ' + refused, 'Schick ein Foto der Seite Diagnose.');
            if (!given || !dark || !bright) return no('Die Scheinwerfer haben nicht zuverl\u00e4ssig geantwortet.', 'Bitte noch einmal.');
            if (!sameRest(rest, dark, w.ch) || !sameRest(rest, bright, w.ch)) return no('Das Abblendlicht hat sich mit ver\u00e4ndert. Die Fahrt bleibt deshalb gesperrt.');
            const over = dark.every((s) => !lampOn(s[w.ch - 1]));
            say(3, of, 'LOSLASSEN, H\u00e4nde weg: es blitzt', 9000);
            if (!(await resting(6000))) return no('Der Hebel wurde nicht losgelassen.', 'Bitte noch einmal.');
            await hold(1200);
            // ohne Hebel blitzen: folgt das Hebelsignal? Dann waere das Loslassen nicht zu erkennen
            let quiet = true, busy = true;
            heads.road = { ch: w.ch, pwm: w.pwm, hold: false };
            const run = heads.run({ lever, count: 4 }).then((r) => { busy = false; return r; });
            while (busy) { await wait(50); if (stalk.state() !== 'rest') quiet = false; }
            const r = await run;
            if (stopWhy()) throw new Error(stopWhy());
            if (!r || r.n < 4) return no('Blitzen ging nicht: ' + (r ? r.why : 'Fehler') + '.', 'Schick ein Foto der Seite Diagnose.');
            say(4, of, 'Pr\u00fcfe das Abblendlicht', 3000);
            await hold(1500);
            const after = await heads.read('danach');
            if (!after || !sameRest(rest, after, w.ch) || after.some((s) => lampOn(s[w.ch - 1]))) return no('Danach war das Licht nicht wieder wie vorher. Die Fahrt bleibt gesperrt.', 'Licht aus und wieder an, dann Motor neu starten.');
            st.road = { ch: w.ch, pwm: w.pwm, hold: over && seen && quiet };
            log.info('trackflash: Fahrt: ' + JSON.stringify(st.road) + ' (dunkel ' + over + ', Hebel zu sehen ' + seen + ', ruhig ' + quiet + ')');
            st.learned = { ok: true, askRoad: true, lines: ['Haben gerade BEIDE Fernlichter geblitzt, links und rechts versetzt?', 'Und blieb das Abblendlicht die ganze Zeit an?'] };
        } catch (err) {
            flasher.stop('abgebrochen');
            no(String(err && err.message || err));
        } finally {
            await back();
            if (!st.learned || !st.learned.askRoad) st.road = null;
            useKnown();
            st.wizard = null; trigger.reset(Date.now()); changed();
        }
    }
    const answerRoad = (yes) => {
        known.road = yes ? roadOf(st.road) : null; st.road = null; useKnown(); save();
        log.info('trackflash: Fahrt: ' + (yes ? 'best\u00e4tigt' : 'nicht best\u00e4tigt'));
        st.learned = !yes ? { ok: false, lines: ['Gut, dann bleibt es w\u00e4hrend der Fahrt aus.', 'Schick ein Foto der Seite Diagnose.'] }
            : { ok: true, lines: ['Eingerichtet. Beim Fahren blitzt jetzt das Fernlicht, links und rechts versetzt' + (known.road.hold ? '.' : ', nach dem Loslassen.'), 'Nur auf der Rennstrecke.'] };
        changed();
    };
    /** Die Antwort auf die Frage am Ende: danach steht der passende Modus. */
    const answer = (a) => {
        const say2 = { yes: ['hold', null, 'Halten: blitzt, solange du ziehst.'], fog: ['hold', 'fog', 'Halten: Fernlicht an, die Nebler blitzen dazu.'],
            tap: ['tap', null, 'Antippen: Fernlicht und Nebler blitzen nach dem Loslassen.'] }[a];
        settings.set('trigger', say2[0]);
        if (say2[1]) settings.set('lights', say2[1]); else if (settings.get('lights') === 'fog') settings.set('lights', 'together');
        log.info('trackflash: Antwort: ' + a);
        st.learned = { ok: true, lines: [say2[2], 'Jetzt auf der Seite Strecke einschalten.'] }; changed();
    };

    find();
    return { st, stalk, flasher, heads, parked, known, usable, setTrack, wizard, wizardRoad, answer, answerRoad, hint, find: () => { tries = 0; return find(); },
        cancel: () => { cancel = true; flasher.stop('abgebrochen'); }, onChange: (f) => listeners.push(f),
        test: () => { if (!parked.moving() && !st.wizard) go({ count: 6 }); } };
}

/** Der Zustand des Autos in Worten (kit/condition.js). */
const stateName = (n) => ({ 5: 'Z\u00fcndung aus', 7: 'Z\u00fcndung an, Motor aus', 8: 'startet', 10: 'fahrbereit', 12: 'schaltet ab' }[n] || (n === undefined ? 'unbekannt' : 'geparkt')) + (n === undefined ? '' : ' (' + n + ')');

const WHY = {
    pull: ['Beim Ziehen hat sich kein Lichtsignal ge\u00e4ndert.', 'Motor an? Dann noch einmal einlernen.'],
    latch: ['Dauerfernlicht wurde nicht erkannt.', 'Abblendlicht einschalten, Fernlichtassistent aus, noch einmal.'],
    same: ['Dein Auto meldet Ziehen und Dauerfernlicht gleich. Halten geht so nicht.', 'Eingestellt ist jetzt "Antippen".'],
    day: ['Bei diesem Licht meldet dein Auto Ziehen wie Dauerfernlicht.', 'Fahr auf der Strecke mit eingeschaltetem Abblendlicht.'],
};

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const b = ctx.background || await background(ctx);
        const { st, stalk, flasher, parked } = b;
        let page = 0, rendering = false, dirty = true, drawn = 0, ticked = 0;
        // gezeichnet wird nur in der Schleife, also nur, wenn die Seite zu sehen ist
        const redraw = () => { dirty = true; return null; };
        st.view = () => (Date.now() - ticked < 2000 ? page : -1);
        const lit = { literal: true }, strong = { literal: true, font: 'bold' };
        const dot = (cv, t, y, ok, text) => { cv.arc(52, y - 6, 0, 7, 0, 360, ok ? GREEN : t.crit); cv.text(text, 72, y, 19, ok ? t.text : t.dim, lit); };
        const choice = (cv, t, y, key, def, items) => G.segment(cv, t, 796, y, 760, 50, items.map(([k, n]) => ({
            label: n, key: key + '-' + k, on: String(settings.get(key) || def) === k, run: () => { settings.set(key, k, 'user'); return redraw(); } })));
        const lastText = (l) => (l.n ? l.n + ' Blitze, ' + (l.n / Math.max(0.1, l.ms / 1000)).toFixed(1) + ' pro s, ' + (l.note ? l.note + ', ' : '') + 'Ende: ' : '') + l.why;

        function drawTrack(cv, t) {
            const mode = settings.get('trigger') || 'hold', ready = !!flasher.at && b.usable();
            G.panel(cv, t, 24, 44, 736, 468, 'Streckenmodus');
            G.button(cv, t, 44, 106, 696, 126, st.track ? 'AN' : 'AUS', () => { b.setTrack(!st.track); return redraw(); },
                { primary: st.track, color: st.track ? GREEN : undefined, key: 'track', busy: !st.track && (!ready || !!st.wizard) });
            const how = { hold: ['Ziehen und halten: blitzt. Loslassen: aus.', 'Dauerfernlicht bleibt normal.'],
                taphold: ['Kurz antippen, dann sofort ziehen und halten: blitzt.', 'Einmal ziehen und Dauerfernlicht bleiben normal.'],
                tap: ['Kurz antippen: blitzt nach dem Loslassen.', 'L\u00e4nger ziehen und Dauerfernlicht bleiben normal.'] }[mode];
            cv.text(how[0], 44, 276, 21, t.text, lit); cv.text(how[1], 44, 306, 19, t.dim, lit);
            dot(cv, t, 350, !!flasher.at, 'Licht: ' + flasher.found);
            if (b.known.road) dot(cv, t, 410, !b.heads.bad, 'Fahrt: eingerichtet (nur Fernlicht, links und rechts versetzt)');
            else if (st.standOnly) dot(cv, t, 410, false, 'Fahrt: abgelehnt, erst einrichten (Seite Einlernen)');
            dot(cv, t, 380, b.usable(), mode !== 'hold' ? 'Hebel: bereit' : b.usable() ? 'Hebel: eingelernt' : 'Hebel: erst einlernen (n\u00e4chste Seite)');
            cv.text('Nur Rennstrecke und Privatgel\u00e4nde, nie im \u00f6ffentlichen Verkehr.', 44, 446, 19, t.warn, strong);
            cv.text('Geht beim Neustart der Headunit und beim Verlassen des Autos aus.', 44, 478, 18, t.dim, lit);

            G.panel(cv, t, 776, 44, 800, 468, 'Einstellungen');
            cv.text('Hebel', 796, 112, 18, t.dim, lit);
            choice(cv, t, 120, 'trigger', 'hold', [['hold', 'Halten'], ['taphold', 'Tippen + halten'], ['tap', 'Antippen']]);
            cv.text('Lichter', 796, 198, 18, t.dim, lit);
            choice(cv, t, 206, 'lights', 'together', [['together', 'Zusammen'], ['alternate', 'Abwechselnd'], ['high', 'Fernlicht'], ['fog', 'Nebler']]);
            cv.text('Blitzdauer', 796, 284, 18, t.dim, lit);
            choice(cv, t, 292, 'flashMs', '80', [['60', '60 ms'], ['80', '80 ms'], ['100', '100 ms'], ['150', '150 ms']]);
            if (mode === 'tap') {
                cv.text('Blitze pro Antippen', 796, 370, 18, t.dim, lit);
                choice(cv, t, 378, 'salvo', '4', [['3', '3'], ['4', '4'], ['6', '6'], ['10', '10']]);
            }
            const l = flasher.last;
            cv.text(flasher.running ? 'Blitzt ...' : l ? 'Zuletzt: ' + lastText(l) : 'Noch nicht geblitzt.', 796, 460, 19, t.text, lit);
            if (b.hint()) cv.text(b.hint(), 796, 488, 18, t.warn, lit);
            else if (flasher.noFog) cv.text('Nebler: ' + flasher.noFog, 796, 488, 18, t.warn, lit);
        }

        function drawLearn(cv, t) {
            G.panel(cv, t, 24, 44, 1552, 468, 'Hebel einlernen');
            const w = st.wizard, r = st.learned;
            if (w) {
                const left = w.left();
                cv.text('Schritt ' + w.step + ' von ' + w.of, 44, 140, 24, t.dim, lit);
                cv.text(w.text, 44, 220, 48, t.text, strong);
                cv.fillRect(44, 266, 1512, 18, '#ffffff22');
                cv.fillRect(44, 266, Math.max(1, Math.round(1512 * (1 - left / w.ms))), 18, t.accent);
                cv.text(left > 0 ? 'Noch ' + Math.ceil(left / 1000) + ' s' : 'Moment ...', 44, 326, 24, t.dim, lit);
                G.button(cv, t, 44, 380, 300, 72, 'Abbrechen', () => { b.cancel(); return redraw(); }, { key: 'cancel' });
                return;
            }
            const lines = r ? r.lines : ['Die App lernt, wie dein Auto Ziehen und Dauerfernlicht meldet, und testet das Blitzen. Dauert etwa 45 Sekunden.',
                'Vorher: im Stand, Motor an, Abblendlicht an, Fernlichtassistent aus, niemand vor dem Auto.'];
            lines.forEach((s, i) => cv.text(s, 44, 136 + i * 34, 23, r && !r.ok ? t.warn : t.text, lit));
            if (r && r.askRoad) {
                G.button(cv, t, 44, 214, 490, 84, 'Ja, beides', () => { b.answerRoad(true); return redraw(); }, { primary: true, color: GREEN, key: 'road-yes' });
                G.button(cv, t, 554, 214, 490, 84, 'Nein', () => { b.answerRoad(false); return redraw(); }, { key: 'road-no' });
                return;
            }
            if (r && r.ask) {
                G.button(cv, t, 44, 214, 490, 84, 'Hat geblitzt', () => { b.answer('yes'); return redraw(); }, { primary: true, color: GREEN, key: 'ans-yes' });
                cv.text('Blieb es an, w\u00e4hle, was dir lieber ist:', 44, 350, 21, t.dim, lit);
                G.button(cv, t, 44, 370, 490, 72, 'Antippen', () => { b.answer('tap'); return redraw(); }, { key: 'ans-tap' });
                G.button(cv, t, 554, 370, 490, 72, 'Halten, nur Nebler', () => { b.answer('fog'); return redraw(); }, { key: 'ans-fog' });
                cv.text('Alle Lichter blitzen nach dem Loslassen.', 44, 474, 18, t.dim, lit);
                cv.text('Fernlicht bleibt an, die Nebler blitzen dazu.', 554, 474, 18, t.dim, lit);
                return;
            }
            G.button(cv, t, 44, 214, 490, 84, r || stalk.pick ? 'Neu einlernen' : 'Einlernen starten', () => { b.wizard(false); return redraw(); }, { primary: !(r && r.ok), key: 'learn', busy: flasher.running });
            if (b.known.pick && b.known.misses) {
                G.button(cv, t, 554, 214, 490, 84, 'Auch mit Tagfahrlicht', () => { b.wizard(true); return redraw(); }, { key: 'learn-day', busy: flasher.running });
                G.button(cv, t, 1064, 214, 490, 84, b.known.road ? 'Fahrt neu einrichten' : 'F\u00fcr die Fahrt einrichten', () => { b.wizardRoad(); return redraw(); }, { key: 'learn-road', busy: flasher.running });
                cv.text('F\u00fcr die Fahrt: falls dein Auto das Blitzen beim Fahren ablehnt. Im Stand, Motor an, Abblendlicht an, niemand davor.', 44, 384, 19, t.dim, lit);
                cv.text('Am Tag ohne Abblendlicht kann dein Auto den Hebel anders melden: Licht auf Tagfahrlicht, dann hier noch einmal ziehen.', 44, 350, 19, t.dim, lit);
            }
            if (b.known.pick) cv.text('Gelernt: ' + b.known.pick.key.replace(/^.*\./, '') + ' = ' + b.known.pick.pulls.join(' oder ')
                + (b.known.clear ? '   Nachlauf ' + b.known.clear + ' ms' : '') + (b.known.misses ? '   Pausen ' + b.known.misses : ''), 44, 480, 18, t.dim, lit);
        }

        function drawDiag(cv, t) {
            G.panel(cv, t, 24, 44, 736, 468, 'Test im Stand');
            cv.text('6 Blitze ohne Hebel. Blitzen beide Seiten und die Nebler?', 44, 116, 20, t.text, lit);
            G.button(cv, t, 44, 136, 340, 68, flasher.running ? 'Stop' : 'Test blitzen', () => { if (flasher.running) flasher.stop(); else b.test(); return redraw(); },
                { primary: true, key: 'test', busy: !flasher.at || parked.moving() || !!st.wizard });
            G.button(cv, t, 400, 136, 340, 68, 'Licht neu suchen', () => { b.find(); return redraw(); }, { key: 'find', busy: !!flasher.finding || flasher.running || !!st.wizard });
            cv.text('Licht: ' + flasher.found, 44, 246, 19, t.text, lit);
            if (flasher.last) cv.text('Zuletzt: ' + lastText(flasher.last), 44, 274, 18, t.dim, lit);
            const no = flasher.refusal;
            if (no) cv.text('Abgelehnt: ' + no.what + ', ' + no.nrc + (no.kmh ? ' bei ' + no.kmh + ' km/h' : '') + ', Auto: ' + stateName(st.cond), 44, 300, 18, t.warn, lit);
            flasher.report.forEach((s, i) => cv.text(s, 44 + (i % 2) * 350, 334 + Math.floor(i / 2) * 26, 18, t.dim, lit));
            cv.text('Ganzes Protokoll: oben auf Settings, dann QR log.', 44, 480, 18, t.dim, lit);
            G.panel(cv, t, 776, 44, 800, 468, 'Hebel jetzt');
            const s = stalk.state(), name = { pull: 'GEZOGEN', latch: 'DAUERFERNLICHT', rest: 'RUHE', on: 'FERNLICHT AN' }[s] || 'KEIN SIGNAL';
            cv.text(name, 796, 146, 40, s === 'pull' ? GREEN : t.text, strong);
            const keys = Object.keys(stalk.values).filter((k) => /beam|flash|main|high/i.test(k)).sort().slice(0, 11);
            keys.forEach((k, i) => cv.text(k.replace(/^.*?\./, '') + ' = ' + stalk.values[k], 796, 190 + i * 27, 17, t.dim, lit));
        }

        async function render() {
            if (rendering) return;
            rendering = true; dirty = false; drawn = Date.now();
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                [drawTrack, drawLearn, drawDiag][page](cv, t);
                G.frame(cv, t, TABS, page, []);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }
        ctx.onTab((i) => { page = Math.max(0, Math.min(TABS.length - 1, i || 0)); return redraw(); });
        if (ctx.onLayout) ctx.onLayout(redraw);
        b.onChange(redraw);
        ctx.loop('MAIN', 8, () => {
            const t = Date.now(), back = t - ticked > 1000;      // wieder zu sehen: neu zeichnen
            ticked = t;
            // Knoepfe leuchten kurz nach: nach einer Aenderung noch ein paar Bilder; laufende Anzeigen 4 Mal pro Sekunde
            const live = page === 2 || (page === 1 && st.wizard);
            return dirty || back || (live && t - drawn >= 250) || t - drawn >= 1000 ? render() : null;
        });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
