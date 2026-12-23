'use strict';
/**
 * Pops - leichtes Blubbern aus den Lautsprechern, wenn der Fahrer vom Gas geht. Den Ton macht das Tool pops-audiod; die
 * App liest Drehzahl, Pedal und Moment und reicht sie weiter. Am Motor und an der Diagnose wird nichts gemacht.
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Feed } = require('./feed');
const { Link } = require('./link');

const W = 1600, H = 520;
const TABS = ['Pops', 'Diagnose'];
const GREEN = '#2fd27a';

async function background(bg) {
    const { settings, signals, log } = bg;
    const listeners = [], changed = () => listeners.forEach((f) => f());
    const st = { panic: false, seen: 0 };
    const link = new Link(log, changed);
    const feed = new Feed(signals, log, () => { if (cfg().on) link.params(feed.now()); });
    const flag = (k, def) => { const v = settings.get(k); return v === undefined || v === null ? def : v === true || v === 'true'; };
    const cfg = () => ({ on: flag('on', true) && !st.panic, style: settings.get('style') || 'soft', level: +settings.get('level') || 75, wide: flag('wide', true), shift: flag('shift', true) });
    const push = () => { link.configure(cfg()); changed(); };
    link.cfg = cfg();
    settings.onChange(push);
    if (bg.onPanic) bg.onPanic((on) => { st.panic = !!on; push(); });
    // die Drehzahl kommt nur bei Aenderung: dazwischen das letzte Bild noch einmal schicken
    setInterval(() => { if (cfg().on && Date.now() - link.sentAt >= 200) link.params(feed.now()); }, 200);
    // Seite offen: der Dienst sieht nach, ob Musik laeuft
    setInterval(() => { if (Date.now() - st.seen < 2000) link.send({ op: 'look' }); }, 1000);
    feed.start(); link.connect();
    return { st, link, feed, cfg, flag, onChange: (f) => listeners.push(f), test: () => { if (!st.panic) link.send({ op: 'test' }); } };
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const b = ctx.background || await background(ctx);
        const { st, link, feed } = b;
        let page = 0, rendering = false, dirty = true, drawn = 0;
        // gezeichnet wird nur in der Schleife, also nur, wenn die Seite zu sehen ist
        const redraw = () => { dirty = true; return null; };
        const lit = { literal: true }, strong = { literal: true, font: 'bold' };
        const set = (k, v) => { settings.set(k, v, 'user'); return redraw(); };
        const dot = (cv, t, y, c, text) => { cv.arc(54, y - 7, 0, 8, 0, 360, c); cv.text(text, 78, y, 21, t.text, lit); };
        const choice = (cv, t, y, key, def, items) => G.segment(cv, t, 796, y, 760, 56, items.map(([k, n]) => ({
            label: n, key: key + '-' + k, on: String(settings.get(key) || def) === k, run: () => set(key, k) })));
        const yesno = (cv, t, y, key, def, names) => G.segment(cv, t, 796, y, 760, 56, [true, false].map((v, i) => ({
            label: names[i], key: key + '-' + v, on: b.flag(key, def) === v, run: () => set(key, v) })));
        const drive = () => { const p = feed.now(); return p ? p.rpm + ' U/min' + (p.throttle !== null ? ', Gas ' + Math.round(p.throttle * 100) + ' %' : '') : 'Motor aus oder keine Daten'; };

        function drawMain(cv, t) {
            const s = link.live, on = b.flag('on', true) && !st.panic;
            G.panel(cv, t, 24, 44, 736, 468, 'Blubbern');
            G.button(cv, t, 44, 106, 696, 110, on ? 'AN' : 'AUS', () => set('on', !b.flag('on', true)), { primary: on, color: on ? GREEN : undefined, key: 'on', busy: st.panic });
            dot(cv, t, 262, s ? GREEN : t.crit, 'Tondienst: ' + link.why);
            dot(cv, t, 296, s && s.music ? GREEN : t.warn, s && s.music ? s.music + '-Musik l\u00e4uft' : 'Keine Musik: \u00fcber CarPlay oder Android Auto starten');
            dot(cv, t, 330, feed.fresh ? GREEN : t.dim, drive());
            // was sich unter Last ansammelt; beim Loslassen blubbert es, wenn genug da ist
            cv.text(s && s.burning ? 'blubbert' : 'Ladung (steigt beim Gasgeben)', 44, 378, 18, t.dim, lit);
            cv.fillRect(44, 390, 696, 14, '#ffffff22');
            if (s && s.charge > 0.01) cv.fillRect(44, 390, Math.max(2, Math.round(696 * s.charge)), 14, s.burning ? GREEN : t.accent);
            if (s && s.error) cv.text('Fehler: ' + s.error, 44, 446, 19, t.warn, lit);
            else cv.text('Ohne laufende Musik ist nichts zu h\u00f6ren.', 44, 446, 19, t.dim, lit);
            cv.text('Nur Ton im Innenraum. Am Motor \u00e4ndert sich nichts.', 44, 478, 19, t.dim, lit);

            G.panel(cv, t, 776, 44, 800, 468, 'Klang');
            choice(cv, t, 106, 'style', 'soft', [['soft', 'Dezent'], ['sport', 'Sportlich'], ['rally', 'Rallye']]);
            cv.text('Lautst\u00e4rke (geht mit dem Musikregler mit)', 796, 192, 18, t.dim, lit);
            choice(cv, t, 200, 'level', '75', [['25', '25 %'], ['50', '50 %'], ['75', '75 %'], ['100', '100 %']]);
            cv.text('Raum', 796, 286, 18, t.dim, lit);
            yesno(cv, t, 294, 'wide', true, ['Breit', 'Mitte']);
            cv.text('Knall beim Hochschalten', 796, 380, 18, t.dim, lit);
            G.segment(cv, t, 796, 388, 372, 56, [false, true].map((v) => ({ label: v ? 'An' : 'Aus', key: 'shift-' + v, on: b.flag('shift', true) === v, run: () => set('shift', v) })));
            G.button(cv, t, 1184, 388, 372, 56, s && s.testing ? 'Probe l\u00e4uft' : 'Probe', () => { b.test(); return redraw(); }, { primary: true, key: 'test', busy: !s || !s.music || s.testing });
            cv.text('Probe: 1 s Gas, dann loslassen. Geht auch mit Motor aus.', 796, 478, 18, t.dim, lit);
        }

        function drawDiag(cv, t) {
            const s = link.live, f = feed.now();
            const rows = (x, list) => list.forEach((r, i) => { cv.text(r[0], x, 116 + i * 34, 19, t.dim, lit); cv.text(String(r[1]), x + 190, 116 + i * 34, 19, t.text, lit); });
            G.panel(cv, t, 24, 44, 736, 468, 'Fahrdaten');
            rows(44, [['Drehzahl', feed.rpm === null ? '-' : feed.rpm.toFixed(0) + (feed.fresh ? '' : ' (alt)')],
                ['Moment', feed.torque === null ? '-' : feed.torque.toFixed(1) + ' Nm'],
                ['Pedal', feed.pedal === null ? '-' : feed.pedal.toFixed(1) + ' %, Ruhe ' + feed.rest.toFixed(1) + (feed.moved ? '' : ', noch nicht bewegt')],
                ['Gerechnet mit', f ? (f.throttle === null ? 'Moment' : feed.moved ? 'Pedal' + (f.torque === null ? '' : ' und Moment') : 'Drehzahlverlauf') : '-'],
                ['Signal Drehzahl', feed.state.rpm], ['Signal Moment', feed.state.torque], ['Signal Pedal', feed.state.pedal]]);
            cv.text('Ganzes Protokoll: oben auf Settings, dann QR log.', 44, 478, 18, t.dim, lit);
            G.panel(cv, t, 776, 44, 800, 468, 'Tondienst');
            rows(796, [['Dienst', link.why + (s ? ', Version ' + s.version : '')], ['Musik', s ? s.music || 'keine' : '-'], ['Mischt gerade', s ? (s.mixing ? 'ja' : 'nein') : '-'],
                ['Aussetzer', s ? s.drops + ' / zu sp\u00e4t ' + s.late : '-'], ['Vorlauf', s ? s.lead + ' ms, Echtzeit ' + (s.rt || '-') : '-'],
                ['Knaller', s ? s.pops : '-'], ['Python', s ? (s.python ? 'gefunden' : 'fehlt') : '-'], ['Fehler', s ? s.error || 'keiner' : '-']]);
            (s && s.rings || []).forEach((r, i) => cv.text(r, 796, 412 + i * 30, 18, t.dim, lit));
        }

        async function render() {
            if (rendering) return;
            rendering = true; dirty = false; drawn = Date.now();
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                [drawMain, drawDiag][page](cv, t);
                G.frame(cv, t, TABS, page, []);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }
        ctx.onTab((i) => { page = Math.max(0, Math.min(TABS.length - 1, i || 0)); return redraw(); });
        if (ctx.onLayout) ctx.onLayout(redraw);
        b.onChange(redraw);
        ctx.loop('MAIN', 8, () => {
            const t = Date.now(), first = t - st.seen > 1500;
            st.seen = t;
            if (first) link.send({ op: 'look' });
            // hoechstens 5 Bilder pro Sekunde, wenn nur Werte laufen
            return first || (dirty && t - drawn >= 120) || t - drawn >= 1000 || (feed.fresh && t - drawn >= 250) ? render() : null;
        });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
