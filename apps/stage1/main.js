'use strict';
/**
 * Stage 1 - Leistung vor und nach dem Tuning vergleichen und auf Ausreisser achten. Liest nur: Fahrdaten, die das Auto
 * ohnehin verschickt, und waehrend einer Vollgasfahrt ein paar Motorwerte (ecu.js). Geschrieben wird am Auto nichts.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const P = require('./pulls');
const Watch = require('./watch');
const { Live, clock, num } = require('./live');
const { Ecu } = require('./ecu');

const W = 1600, H = 520;
const TABS = ['Vergleich', 'Wächter', 'Fahrten'];
const GREEN = '#2fd27a', SERIE = '#8fb4e6', STAGE = '#ff8a3d';
const NAMES = { serie: 'Serie', stage1: 'Stage 1' };

async function background(bg) {
    const { settings, signals, log } = bg;
    const file = bg.dataDir ? path.join(bg.dataDir, 'fahrten.json') : null, listeners = [];
    const live = new Live(signals, log, ['rpm', 'speed', 'gLong', 'temps', 'gear', 'torque', 'pedal', 'outside']), ecu = new Ecu(signals, log);
    const st = { runs: [], nr: 0, since: { serie: 0, stage1: 0 }, busy: false, note: '', saved: true };
    const changed = () => listeners.forEach((f) => f());
    try {
        const d = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (d && Array.isArray(d.runs)) { st.runs = d.runs.filter((r) => r && num(r.nr) && num(r.k) && num(r.ps) && Array.isArray(r.curve) && NAMES[r.tag]); st.nr = Math.max(0, +d.nr || 0, ...st.runs.map((r) => r.nr)); if (d.since) st.since = { serie: +d.since.serie || 0, stage1: +d.since.stage1 || 0 }; }
    } catch (e) { /* noch keine */ }
    const save = () => {
        if (!file) return;
        try { fs.writeFileSync(file + '.tmp', JSON.stringify({ nr: st.nr, since: st.since, runs: st.runs })); fs.renameSync(file + '.tmp', file); st.saved = true; } catch (e) { if (st.saved) log.warn('fahrten: ' + e.message); st.saved = false; }
    };
    const watching = () => { const v = settings.get('watch'); return !(v === false || v === 'false') && !ecu.off; };
    const tag = () => (settings.get('tag') === 'stage1' ? 'stage1' : 'serie');

    /* --- eine Vollgasfahrt --- */
    let dme = [], polling = null, peak = null, base = null, probeAt = 0, tries = 0, baroAt = 0;
    const poll = async (start) => {
        while (st.busy && watching() && clock.now() - start < 40000) {
            const t = clock.now(); let d = null;
            try { d = await ecu.sample(); } catch (e) { break; }
            if (d && Object.keys(d).length) dme.push(Object.assign({ t: (t + clock.now()) / 2 }, d));
            // antwortet er nicht oder sofort: nicht heisslaufen
            await new Promise((r) => setTimeout(r, d ? 5 : 250));
        }
    };
    const rec = new P.Recorder((t) => { st.busy = true; dme = []; peak = { oil: live.v.oil, coolant: live.v.coolant }; polling = ecu.probed && !ecu.busy ? poll(t).catch(() => {}) : null; changed(); }, (pull, why) => {
        st.busy = false; const p = polling, pk = peak; polling = null;
        if (!pull) { st.note = why; changed(); return; }
        const o = { weight: +settings.get('weight') || 1450, loss: +settings.get('loss') || 15, outside: live.v.outside, oil: pk.oil, coolant: pk.coolant }, tg = tag(), nr = ++st.nr;
        Promise.resolve(p).then(() => { const D = dme; o.baro = ecu.baro; return keep(pull, D, o, tg, nr); }).catch((e) => log.warn('fahrt: ' + (e && e.stack || e)));
    });
    async function keep(pull, D, o, tg, nr) {
        const run = P.summarize(pull, D, o);
        if (!run) { st.note = 'zu wenige Messwerte'; changed(); return; }
        run.nr = nr; run.at = Date.now(); run.tag = tg; run.mis = null; st.note = ''; st.last = run;
        const verdict = () => { run.items = Watch.judge(run, Watch.reference(st.runs, run, st.since[tg])); run.level = Watch.worst(run.items); };
        verdict(); st.runs.unshift(run); st.runs = P.prune(st.runs); save(); changed();
        // Aussetzer zaehlt der Motor selbst mit: nach der Fahrt nachlesen, was dazugekommen ist
        await new Promise((r) => setTimeout(r, 2000));
        if (watching() && !st.busy) {
            const m = await ecu.misfires();
            if (m) { run.mis = base && base.length === m.length ? m.map((x, i) => (x >= base[i] ? x - base[i] : x)) : m; base = m; verdict(); save(); changed(); }
        }
        log.info('Fahrt ' + nr + ': ' + JSON.stringify(Object.assign({}, run, { curve: run.curve.length, items: run.items.map((x) => x.key + ':' + x.level).join(' ') })));
    }
    live.on((key, t) => {
        if (key === 'oil' || key === 'coolant') { if (peak && st.busy && num(live.v[key])) peak[key] = Math.max(peak[key] === null ? -99 : peak[key], live.v[key]); return; }
        if (key !== 'speed' && key !== 'rpm' && key !== 'gLong') return;
        const v = live.v; if (!num(v.rpm) || !num(v.speed) || !num(v.gLong)) return;
        rec.push({ t, rpm: v.rpm, v: v.speed, g: v.gLong, ecu: v.torque, gear: v.gear || null, pedal: v.pedal });
    });
    setInterval(async () => {
        const run = num(live.v.rpm) && live.v.rpm > 500 && live.fresh('rpm', 5000), t = clock.now();
        if (st.busy && !live.fresh('rpm', 3000)) rec.finish();        // die Daten sind mitten in der Fahrt ausgeblieben
        if (!run || st.busy || !watching() || ecu.busy) return;
        if (!ecu.probed) {
            if (tries && t - probeAt < (tries < 4 ? 30000 : 600000)) return;
            tries++; probeAt = t; baroAt = t;
            try { if (await ecu.probe()) base = await ecu.misfires(); } catch (e) { log.warn('ecu: ' + e); }
            changed();
        } else if (t - baroAt > 900000) { baroAt = t; const b = await ecu.readBaro(); if (b !== null) ecu.baro = b; }
    }, 2000);
    if (bg.onPanic) bg.onPanic((on) => { ecu.off = !!on; if (on) ecu.link.cancel(); changed(); });
    settings.onChange(changed);
    ecu.init().then(changed); live.start();
    log.info('Stage 1, ' + st.runs.length + ' Fahrten gespeichert');
    return {
        st, live, ecu, rec, tag, watching, onChange: (f) => listeners.push(f),
        setTag: (x) => { settings.set('tag', x, 'user'); changed(); },
        drop: (nr) => { st.runs = st.runs.filter((r) => r.nr !== nr); save(); changed(); },
        /** Ab jetzt gelten die naechsten Fahrten als Referenz (nach neuem Kennfeld, neuen Reifen, ...). */
        renew: () => { st.since[tag()] = st.nr; save(); changed(); },
        /** Verglichen werden nur Fahrten mit demselben Gewicht und denselben Verlusten wie die neueste. */
        compare: () => { const n = st.runs[0], r = n ? st.runs.filter((x) => x.weight === n.weight && x.loss === n.loss) : []; return Object.assign(P.compare(r), { left: st.runs.length - r.length }); },
        refs: () => st.runs.filter((r) => r.tag === tag() && r.nr > st.since[tag()]).length,
    };
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, log } = ctx;
        const b = ctx.background || await background(ctx);
        const { st, live, ecu } = b;
        let page = 0, unit = 'ps', sel = null, rendering = false, dirty = true, drawn = 0;
        // gezeichnet wird nur in der Schleife, also nur, wenn die Seite zu sehen ist
        const redraw = () => { dirty = true; return null; };
        const lit = { literal: true }, bold = { literal: true, font: 'bold' };
        const col = (t, l) => ({ ok: GREEN, warn: t.warn, crit: t.crit, info: SERIE }[l] || t.dim);
        const sign = (x) => (x >= 0 ? '+' : '-') + Math.abs(Math.round(x));
        const when = (r) => { const d = new Date(r.at), p = (n) => String(n).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '. ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
        const fit = (cv, text, x, y, size, c, w, o) => { let s = size; while (s > 15 && cv.textWidth(text, s, o) > w) s -= 1; cv.text(text, x, y, s, c, o); };
        const status = () => {
            if (st.busy) return 'Vollgasfahrt läuft';
            const v = live.v; if (!num(v.rpm) || !num(v.speed) || !num(v.gLong)) return 'Warte auf Fahrdaten';
            return st.note ? 'Letzter Versuch ' + st.note : 'Bereit. Warm fahren, Gang von Hand halten, Vollgas von 2500 bis 6000';
        };

        function drawCompare(cv, t) {
            const c = b.compare(), i = unit === 'ps' ? 1 : 2, all = [].concat(c.a ? c.a.curve : [], c.b ? c.b.curve : []), top = P.max(all.map((x) => x[i])) || 0;
            G.panel(cv, t, 24, 44, 1000, 468, unit === 'ps' ? 'Leistung in PS' : 'Drehmoment in Nm');
            const lo = all.length ? Math.floor(P.min(all.map((x) => x[0])) / 500) * 500 : 1500, hi = all.length ? Math.ceil(P.max(all.map((x) => x[0])) / 500) * 500 : 6500;
            G.chart(cv, t, 40, 96, 968, 350, { xMin: lo, xMax: Math.max(hi, lo + 1000), yMin: 0, yMax: Math.max(100, Math.ceil(top * 1.12 / 50) * 50), xStep: 500, yStep: 50, xUnit: '',
                series: [{ pts: (c.a ? c.a.curve : []).map((x) => [x[0], x[i]]), color: SERIE, width: 3 }, { pts: (c.b ? c.b.curve : []).map((x) => [x[0], x[i]]), color: STAGE, width: 4, fill: 0.12 }], empty: ' ' });
            if (!all.length) { cv.text('Noch keine Vollgasfahrt.', 524, 250, 28, t.text, { literal: true, align: 'center' }); cv.text('Fahr vor dem Tuning drei bis fünf, danach wieder: gleiche Strecke, gleicher Gang.', 524, 288, 21, t.dim, { literal: true, align: 'center' }); }
            [['Serie', SERIE, c.a], ['Stage 1', STAGE, c.b]].forEach(([n, k, x], j) => { cv.fillRect(60 + j * 230, 476, 26, 5, k); cv.text(n + (x ? ' (' + x.n + (x.n === 1 ? ' Fahrt)' : ' Fahrten)') : ' (keine)'), 96 + j * 230, 485, 20, x ? t.text : t.dim, lit); });
            G.segment(cv, t, 760, 456, 248, 46, [['ps', 'PS'], ['nm', 'Nm']].map(([k, n]) => ({ label: n, key: 'u-' + k, on: unit === k, run: () => { unit = k; return redraw(); } })));

            G.panel(cv, t, 1040, 44, 536, 290, c.a && c.b ? 'Gewinn' : 'Ergebnis');
            const row = (y, n, x, k) => { cv.text(n, 1060, y, 22, k, bold); fit(cv, x ? Math.round(x.ps) + ' PS bei ' + x.psAt + ', ' + Math.round(x.nm) + ' Nm' + (num(x.spread) ? ', ±' + Math.max(1, Math.round(x.spread)) : '') : 'noch keine Fahrt', 1160, y, 22, x ? t.text : t.dim, 400, lit); };
            if (c.dPs !== null) { cv.text(sign(c.dPs) + ' PS', 1060, 156, 62, c.dPs >= 0 ? GREEN : t.warn, bold); cv.text(sign(c.dNm) + ' Nm', 1330, 156, 46, t.text, bold); }
            else cv.text(st.runs.length ? 'Der Vergleich kommt, sobald es beide Seiten gibt.' : 'Hier steht später, was das Tuning bringt.', 1060, 140, 21, t.dim, lit);
            row(204, 'Serie', c.a, SERIE); row(240, 'Stage 1', c.b, STAGE);
            const g = c.b || c.a; let foot = '';
            if (c.dEcu !== null && c.dEcu !== undefined) foot = 'Laut Motorsteuergerät: ' + Math.round(c.a.ecuNm) + ' auf ' + Math.round(c.b.ecuNm) + ' Nm';
            else if (g && num(g.ecuNm)) foot = 'Laut Motorsteuergerät: ' + Math.round(g.ecuNm) + ' Nm';
            cv.text(foot, 1060, 280, 20, t.dim, lit);
            const few = c.a && c.b && Math.min(c.a.n, c.b.n) < 3;
            fit(cv, few ? 'Noch unsicher: mindestens drei Fahrten je Seite.' : g ? (g.gear ? g.gear + '. Gang. ' : '') + 'Zahlen sind geschätzt, der Unterschied zählt.' : '', 1060, 312, 20, few ? t.warn : t.dim, 500, lit);

            G.panel(cv, t, 1040, 350, 536, 162, 'Motor ist gerade');
            G.segment(cv, t, 1060, 402, 496, 56, ['serie', 'stage1'].map((k) => ({ label: NAMES[k], key: 'tag-' + k, on: b.tag() === k, run: () => { b.setTag(k); return redraw(); } })));
            fit(cv, status(), 1060, 492, 20, st.busy ? GREEN : t.dim, 496, lit);
        }

        function drawWatch(cv, t) {
            const r = st.runs[0], items = r ? r.items || [] : [], l = r ? r.level || 'none' : 'none', c = col(t, l);
            const head = !r ? 'Noch keine Fahrt' : l === 'crit' ? 'Nicht weiter Vollgas fahren' : l === 'warn' ? 'Auffällig: nochmal messen' : l === 'none' ? 'Zu wenige Werte' : 'Alles im Rahmen';
            const odd = items.filter((x) => x.level === 'crit' || x.level === 'warn'), bad = odd.length > 1 ? [odd.map((x) => x.name).join(', ') + ' fallen aus der Reihe'] : odd.map((x) => x.name + ' ' + x.text);
            const sub = !r ? 'Nach jeder Vollgasfahrt stehen hier acht Werte im Vergleich zu deinen ersten Fahrten.' : bad.length ? bad.join('. ') + '.' : 'Letzte Fahrt ' + when(r) + ', ' + NAMES[r.tag] + (r.gear ? ', ' + r.gear + '. Gang' : '') + (b.refs() < 3 ? '. Referenz entsteht noch (' + b.refs() + ' Fahrten).' : '.');
            cv.roundRect(24, 44, 1552, 92, 10, withAlpha(c, l === 'crit' ? 0.3 : 0.14)); cv.fillRect(24, 54, 8, 72, c);
            cv.text(head, 56, 88, 38, t.text, bold); fit(cv, sub, 56, 120, 22, t.text, 1480, lit);
            const X = [84, 300, 640, 860];
            ['Wert', 'Letzte Fahrt', 'Referenz', 'Urteil'].forEach((h, i) => cv.text(h, X[i], 168, 19, t.dim, lit));
            const list = items.length ? items : ['Leistung', 'Ladedruck', 'Benzindruck', 'Klopfregelung', 'Zündaussetzer', 'Ladeluft', 'Öl', 'Kühlwasser'].map((name) => ({ name, level: 'none', text: '' }));
            list.forEach((x, i) => {
                const y = 204 + i * 34; if (i % 2 === 0) cv.fillRect(24, y - 25, 1552, 34, '#ffffff08');
                cv.circle(52, y - 7, 8, x.level === 'none' ? withAlpha(t.text, 0.2) : col(t, x.level)); cv.text(x.name, X[0], y, 23, t.text, lit);
                cv.text(x.value || '--', X[1], y, 23, x.value ? t.text : t.dim, bold); cv.text(x.ref || '', X[2], y, 21, t.dim, lit); fit(cv, x.text || '', X[3], y, 21, x.level === 'ok' || x.level === 'none' ? t.dim : col(t, x.level), 700, lit);
            });
            fit(cv, 'Motor: ' + (b.watching() ? ecu.state : 'Mitlesen ist aus') + '. Richtwerte, kein Ersatz für eine Diagnose beim Tuner.', 48, 494, 20, t.dim, 1180, lit);
            G.button(cv, t, 1276, 466, 300, 46, 'Referenz neu', () => { b.renew(); return redraw(); }, { key: 'renew', confirm: true });
        }

        function drawRuns(cv, t) {
            G.panel(cv, t, 24, 44, 1552, 468, 'Letzte Vollgasfahrten');
            const X = [84, 270, 400, 490, 610, 720, 830, 1050, 1200, 1330, 1450], rows = st.runs.slice(0, 7);
            ['Wann', 'Motor', 'Gang', 'PS', 'Nm', 'Nm (DME)', 'Drehzahl', 'Ladedruck', 'Ladeluft', 'Öl', 'Luft'].forEach((h, i) => cv.text(h, X[i], 122, 19, t.dim, lit));
            if (!rows.length) { cv.text('Noch keine. ' + status() + '.', 48, 190, 24, t.text, lit); cv.text('Gezählt wird Vollgas in einem Gang über mindestens ' + P.SPAN + ' U/min. Bitte nur dort, wo es erlaubt und frei ist.', 48, 228, 21, t.dim, lit); return; }
            if (!rows.some((r) => r.nr === sel)) sel = null;
            rows.forEach((r, i) => {
                const y = 166 + i * 42;
                if (sel === r.nr) cv.roundRect(36, y - 30, 1528, 40, 6, withAlpha(t.accent, 0.2)); else if (i % 2) cv.fillRect(36, y - 30, 1528, 40, '#ffffff08');
                if (cv.own) cv.target(36, y - 30, 1528, 40, () => { sel = sel === r.nr ? null : r.nr; return redraw(); }, 'run' + i, 6);
                cv.circle(56, y - 8, 8, r.level === 'none' ? withAlpha(t.text, 0.2) : col(t, r.level));
                [when(r), NAMES[r.tag], r.gear ? r.gear + '.' : '--', Math.round(r.ps), Math.round(r.nm), num(r.ecuNm) ? r.ecuNm : '--', r.r0 + '-' + r.r1, num(r.boost) ? Watch.de(r.boost, 2) + ' bar' : '--', num(r.iat1) ? r.iat1 + ' °C' : '--', num(r.oil) ? r.oil + ' °C' : '--', num(r.outside) ? r.outside + ' °C' : '--']
                    .forEach((x, k) => cv.text(String(x), X[k], y, 23, k === 0 ? t.dim : k === 1 ? (r.tag === 'serie' ? SERIE : STAGE) : t.text, k === 3 ? bold : lit));
            });
            cv.text(st.runs.length + ' gespeichert. Misslungene Fahrt: antippen und löschen.' + (st.saved ? '' : ' Speichern hat nicht geklappt!'), 48, 488, 20, st.saved ? t.dim : t.warn, lit);
            G.button(cv, t, 1276, 456, 280, 46, 'Löschen', () => { b.drop(sel); sel = null; return redraw(); }, { key: 'drop' + sel, busy: sel === null, confirm: true, color: t.crit });
        }

        async function render() {
            if (rendering) return;
            rendering = true; dirty = false; drawn = Date.now();
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                [drawCompare, drawWatch, drawRuns][page](cv, t);
                G.frame(cv, t, TABS, page, []);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }
        ctx.onTab((i) => { page = Math.max(0, Math.min(TABS.length - 1, i || 0)); return redraw(); });
        if (ctx.onLayout) ctx.onLayout(redraw);
        b.onChange(redraw);
        // waehrend einer Vollgasfahrt wird nicht neu gezeichnet
        ctx.loop('MAIN', 8, () => { const now = Date.now(); return (dirty && now - drawn >= 120) || now < drawn || (!st.busy && now - drawn >= 1000) ? render() : null; });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
