'use strict';
/**
 * Track Day - Coach fuer die Rennstrecke: Reifen, Oel, Wasser, Stintlaenge und Sprit. Liest nur Werte, die das Auto
 * ohnehin verschickt; es wird nichts gesendet und nichts verstellt. Die Regeln stehen in coach.js.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const C = require('./coach');
const { Live, clock, num } = require('./live');

const W = 1600, H = 520;
const TABS = ['Coach', 'Reifendruck', 'Protokoll'];
const GREEN = '#2fd27a', COLD = '#5ab4ff';
const STALE = 3000;      // Beschleunigung, die nicht mehr nachkommt, zaehlt nicht

async function background(bg) {
    const { settings, signals, log } = bg;
    const file = bg.dataDir ? path.join(bg.dataDir, 'stints.json') : null, listeners = [];
    const live = new Live(signals, log, ['rpm', 'speed', 'gLong', 'gLat', 'temps', 'tyres', 'fuel', 'outside']);
    const st = new C.Stint(), b = { live, st, seen: 0, saved: true, onChange: (f) => listeners.push(f) };
    const changed = () => listeners.forEach((f) => f());
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(d)) st.done = d.filter((s) => s && num(s.ms) && s.t && s.p).slice(0, 20); } catch (e) { /* noch keins */ }
    const old = st.done.length;
    st.today = 0;        // Stints seit dem Einschalten
    const save = () => {
        if (!file) return;
        try { fs.writeFileSync(file + '.tmp', JSON.stringify(st.done)); fs.renameSync(file + '.tmp', file); b.saved = true; } catch (e) { if (b.saved) log.warn('stints: ' + e.message); b.saved = false; }
    };
    b.data = () => Object.assign({}, live.v, live.fresh('gLat', STALE) && live.fresh('gLong', STALE) ? {} : { gLat: null, gLong: null });
    b.opts = () => ({ stintMin: +settings.get('stint') || 15, oilMax: +settings.get('oil') || 130, ziel: C.targets({ f: settings.get('front'), r: settings.get('rear') }, live.v.soll) });
    b.advice = () => C.advise(b.data(), { phase: st.phase, load: st.load, cur: st.cur, done: st.today ? st.done : [], t: st.t, coolFrom: st.coolFrom }, b.opts());
    const keep = (s) => { if (!s) return; s.when = Date.now(); st.today++; save(); log.info('Stint: ' + JSON.stringify(s)); };
    b.toggle = () => {
        if (st.phase === 'run') { st.manual = true; keep(st.finish(clock.now())); } else st.begin(clock.now(), b.data(), true);
        changed();
    };
    b.clear = () => { st.done = []; st.today = 0; save(); changed(); };
    let was = st.phase, said = '';
    setInterval(() => {
        keep(st.feed(clock.now(), b.data()));
        const a = b.advice()[0], line = st.phase + ': ' + a.text;
        if (line !== said) { said = line; log.info(line); }
        if (was !== st.phase) { was = st.phase; changed(); }
    }, 1000);
    // Reifen: im Stint und bei offener Seite alle 10 s nachfragen
    setInterval(() => { if (st.phase !== 'wait' || Date.now() - b.seen < 3000) live.readTyres(); }, 10000);
    live.start();
    log.info('Track Day, ' + old + ' Stints gespeichert');
    return b;
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, log } = ctx;
        const b = ctx.background || await background(ctx);
        const { st, live } = b;
        let page = 0, rendering = false, dirty = true, drawn = 0;
        // gezeichnet wird nur in der Schleife, also nur, wenn die Seite zu sehen ist
        const redraw = () => { dirty = true; return null; };
        const lit = { literal: true }, right = { literal: true, align: 'right' }, mid = { literal: true, align: 'center' }, bold = { literal: true, font: 'bold' };
        const col = (t, k) => ({ ok: GREEN, warn: t.warn, crit: t.crit, stop: t.crit, cold: COLD, info: COLD, dim: t.dim }[k] || t.text);
        const deg = (x) => (num(x) ? Math.round(x) + ' °C' : '--'), bar = (x) => (num(x) ? C.de(x) : '--');
        const clockText = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
        /** Text, der in die Breite passt: kleiner, wenn er zu lang ist. */
        const fit = (cv, text, x, y, size, c, w, o) => { let s = size; while (s > 16 && cv.textWidth(text, s, o) > w) s -= 2; cv.text(text, x, y, s, c, o); };
        const wrap = (cv, text, size, w) => { const out = ['']; text.split(' ').forEach((x) => { const l = out[out.length - 1], n = l ? l + ' ' + x : x; if (l && cv.textWidth(n, size, lit) > w) out.push(x); else out[out.length - 1] = n; }); return out; };

        function drawCoach(cv, t) {
            const d = live.v, a = b.advice(), top = a[0], c = col(t, top.level), o = b.opts();
            // die eine Ansage
            cv.roundRect(24, 44, 900, 232, 10, withAlpha(c, top.level === 'stop' ? 0.34 : 0.16)); cv.fillRect(24, 58, 8, 204, c);
            fit(cv, top.text, 60, 138, 68, t.text, 840, bold);
            wrap(cv, top.detail, 28, 830).slice(0, 2).forEach((l, i) => cv.text(l, 60, 194 + i * 38, 28, t.text, lit));
            a.slice(1, 3).forEach((m, i) => { const y = 292 + i * 48; cv.roundRect(24, y, 900, 40, 6, withAlpha(col(t, m.level), 0.12)); cv.circle(48, y + 20, 7, col(t, m.level)); fit(cv, m.text + ': ' + m.detail, 68, y + 28, 22, t.text, 836, lit); });
            // Stint und Fluessigkeiten
            const run = st.phase === 'run', ms = run ? st.t - st.cur.at : 0, w = 216;
            const tile = (i, label, value, vc) => { const x = 24 + i * (w + 12); cv.roundRect(x, 396, w, 116, 8, '#ffffff0d'); cv.text(label, x + 14, 424, 19, t.dim, lit); fit(cv, value, x + 14, 482, 46, vc || t.text, w - 28, bold); };
            const grade = (x, cold, hot, crit) => (!num(x) ? t.dim : x >= crit ? t.crit : x >= hot ? t.warn : x < cold ? COLD : GREEN);
            tile(0, 'Öl', deg(d.oil), grade(d.oil, 80, o.oilMax, o.oilMax + 10));
            tile(1, 'Kühlwasser', deg(d.coolant), grade(d.coolant, 70, 112, 118));
            const burn = st.burn(), left = num(d.fuel) && burn ? Math.max(0, Math.floor((d.fuel - 5) / burn)) : null;
            tile(2, left !== null ? 'Sprit, reicht ca. ' + left + ' min' : 'Sprit', num(d.fuel) ? Math.round(d.fuel) + ' l' : '--', num(d.fuel) && d.fuel <= 10 ? t.warn : t.text);
            tile(3, run ? 'Stint, Pause nach ' + o.stintMin + ' min' : st.phase === 'cool' ? 'Stint beendet nach' : 'Stint', run ? clockText(ms) : st.phase === 'cool' && st.cur ? clockText(st.cur.ms) : 'wartet', run && ms > o.stintMin * 60000 ? t.warn : t.text);
            // Reifen von oben
            G.panel(cv, t, 940, 44, 636, 380, 'Reifen');
            const any = C.WHEELS.some((x) => num(d.t[x]) || num(d.p[x]));
            cv.strokeRoundRect(1198, 112, 120, 290, 44, 3, withAlpha(t.text, 0.25)); cv.fillRect(1214, 196, 88, 3, withAlpha(t.text, 0.2));
            const box = run ? null : C.plan(b.data(), st, o.ziel);
            C.WHEELS.forEach((k, i) => {
                const l = k[1] === 'L', y = k[0] === 'F' ? 118 : 272, r = C.wheel(d.t[k], d.p[k], o.ziel[k]), x = l ? 1160 : 1356, al = l ? right : lit;
                cv.roundRect(l ? 1172 : 1310, y + 14, 34, 90, 8, num(d.t[k]) ? col(t, r.col) : withAlpha(t.text, 0.2));
                cv.text(num(d.t[k]) ? Math.round(d.t[k]) + '°' : '--', x, y + 48, 50, num(d.t[k]) ? t.text : t.dim, l ? { literal: true, align: 'right', font: 'bold' } : bold);
                cv.text(bar(d.p[k]) + ' bar', x, y + 84, 28, t.text, al);
                // im Stint gegen das warme Ziel; an der Box zaehlt, worauf jetzt einzustellen ist
                const q = box && box[i], off = q && num(q.now) && q.set !== null && q.now - q.set >= 0.15;
                if (off) cv.text('ablassen auf ' + C.de(q.set), x, y + 114, 21, t.warn, al);
                else if (run || r.pcol === 'crit') cv.text(r.press || r.temp, x, y + 114, 21, col(t, r.press ? r.pcol : r.col), al);
                else cv.text(q && q.set !== null ? 'eingestellt' : r.temp, x, y + 114, 21, q && q.set !== null ? GREEN : col(t, r.col), al);
            });
            if (!any) { cv.roundRect(960, 210, 596, 84, 8, t.bg); cv.text('Noch keine Reifendaten.', 1258, 244, 24, t.text, mid); cv.text('Sie kommen meist erst nach ein paar Minuten Fahrt.', 1258, 276, 20, t.dim, mid); }
            G.button(cv, t, 940, 440, 636, 72, run ? 'Stint beenden' : 'Stint starten', () => { b.toggle(); return redraw(); }, { primary: !run, key: 'stint' });
        }

        function drawPress(cv, t) {
            const rows = C.plan(b.data(), st, b.opts().ziel), X = [48, 330, 500, 690, 870, 1080, 1330];
            G.panel(cv, t, 24, 44, 1552, 348, 'Reifendruck in bar');
            ['Rad', 'Jetzt', 'Im Stint warm', '', 'Ziel warm', 'Jetzt stellen auf', 'Morgens kalt auf'].forEach((h, i) => h && cv.text(h, X[i], 122, 20, t.dim, lit));
            rows.forEach((r, i) => {
                const y = 172 + i * 54, name = r.name[0].toUpperCase() + r.name.slice(1), w = C.wheel(r.hotT, r.hotP, r.ziel);
                if (i % 2) cv.fillRect(36, y - 37, 1528, 54, '#ffffff08');
                cv.text(name, X[0], y, 28, t.text, lit); cv.text(bar(r.now), X[1], y, 32, t.text, bold); cv.text(num(r.nowT) ? Math.round(r.nowT) + '°' : '', X[1] + 66, y, 22, t.dim, lit);
                cv.text(bar(r.hotP), X[2], y, 32, r.hotP === null ? t.dim : col(t, w.press ? w.pcol : ''), bold); cv.text(num(r.hotT) ? Math.round(r.hotT) + '°' : '', X[2] + 66, y, 22, t.dim, lit);
                cv.text(w.press, X[3] - 40, y, 22, col(t, w.pcol), lit);
                cv.text(bar(r.ziel), X[4], y, 32, t.text, bold); cv.text(bar(r.set), X[5], y, 32, r.set === null ? t.dim : GREEN, bold); cv.text(bar(r.cold), X[6], y, 32, r.cold === null ? t.dim : GREEN, bold);
            });
            const s = live.v.soll, low = rows.some((r) => r.low);
            const lines = [rows.some((r) => r.set !== null || r.cold !== null) ? 'So weit ablassen oder nachfüllen, dass der Reifen warm am Ziel liegt.' + (low ? ' Weniger als ' + C.de(C.COLD_MIN) + ' bar am kalten Reifen schlägt die App nie vor.' : '') : 'Vorschläge gibt es nach dem ersten Stint mit warmen Reifen.',
                'Vor der Heimfahrt wieder aufpumpen' + (num(s.FL) && num(s.RL) ? ': Soll kalt vorne ' + C.de(s.FL) + ', hinten ' + C.de(s.RL) + ' bar.' : ' auf den Druck vom Aufkleber in der Tür.'),
                'Gemessen wird die Luft im Reifen, nicht die Lauffläche. Richtwerte: Prüfe mit einem Luftdruckprüfer. Ziele: oben auf Settings.'];
            lines.forEach((l, i) => cv.text(l, 48, 428 + i * 36, 22, i === 1 ? t.text : t.dim, lit));
        }

        function drawLog(cv, t) {
            G.panel(cv, t, 24, 44, 1552, 468, 'Letzte Stints');
            const X = [48, 260, 390, 560, 700, 850, 1010, 1200], max = (o) => { const x = C.WHEELS.map((w) => o[w]).filter(num); return x.length ? Math.max.apply(null, x) : null; };
            ['Wann', 'Dauer', 'Höchsttempo', 'Quer', 'Öl', 'Wasser', 'Reifen', 'Druck max.'].forEach((h, i) => cv.text(h, X[i], 122, 20, t.dim, lit));
            if (!st.done.length) { cv.text('Noch kein Stint.', 48, 190, 28, t.text, lit); cv.text('Er startet von selbst, sobald du flott fährst, und endet beim Ausrollen. Oder du drückst im Coach auf Stint starten.', 48, 230, 22, t.dim, lit); return; }
            st.done.slice(0, 7).forEach((s, i) => {
                const y = 168 + i * 44, d = new Date(s.when || 0), p = (n) => String(n).padStart(2, '0');
                if (i % 2) cv.fillRect(36, y - 31, 1528, 44, '#ffffff08');
                [p(d.getDate()) + '.' + p(d.getMonth() + 1) + '. ' + p(d.getHours()) + ':' + p(d.getMinutes()), clockText(s.ms), Math.round(s.vMax) + ' km/h', C.de(s.gLat, 2) + ' g', deg(s.oil), deg(s.coolant), deg(max(s.t)), num(max(s.p)) ? C.de(max(s.p)) + ' bar' : '--']
                    .forEach((x, k) => cv.text(x, X[k], y, 25, k ? t.text : t.dim, lit));
            });
            G.button(cv, t, 1316, 456, 240, 46, 'Löschen', () => { b.clear(); return redraw(); }, { key: 'clear', confirm: true, color: t.crit });
            if (!b.saved) cv.text('Speichern hat nicht geklappt.', 48, 490, 20, t.warn, lit);
        }

        async function render() {
            if (rendering) return;
            rendering = true; dirty = false; drawn = Date.now();
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                [drawCoach, drawPress, drawLog][page](cv, t);
                G.frame(cv, t, TABS, page, []);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }
        ctx.onTab((i) => { page = Math.max(0, Math.min(TABS.length - 1, i || 0)); return redraw(); });
        if (ctx.onLayout) ctx.onLayout(redraw);
        b.onChange(redraw);
        ctx.loop('MAIN', 8, () => {
            const now = Date.now(), first = now - b.seen > 3000;
            b.seen = now;
            if (first) live.readTyres();
            return dirty || now - drawn >= 500 || now < drawn ? render() : null;
        });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
