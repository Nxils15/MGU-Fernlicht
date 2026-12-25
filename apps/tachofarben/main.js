'use strict';
/**
 * Tacho Farben - faerbt den digitalen BMW-Tacho um: Verlauf links und rechts, Farbe der Zahlen, je Fahrmodus.
 * farben.js: Farben und Vorlagen; feld.js: was wohin kommt; cluster.js: der Weg auf den Tacho. Gelesen werden nur
 * Tempo (Test und Justieren nur im Stand), Fahrmodus und Fahrzeugzustand; an Steuergeraete geht nichts.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { watchCondition } = require('./kit/condition');
const F = require('./farben');
const M = require('./feld');
const { Cluster } = require('./cluster');
const { Anzeige, PAGES, BOX } = require('./anzeige');

const W = 1600, H = 520, TABS = ['Farben', 'Vorlagen', 'Anzeige', 'Einrichten'], SETUP = 3, PEEK_MS = 13000;
const INNER = { speedo: 1, tach: -1, fuel: -1, oil: 1 }, SHOW_MS = 8000, TEST_MS = 25000, PARKED = 3, PINK = '#ff00ff';
const num = (x) => typeof x === 'number' && isFinite(x);
const now = () => process.uptime() * 1000;

function background(bg) {
    const { settings, signals, log } = bg, file = bg.dataDir ? path.join(bg.dataDir, 'farben.json') : null, fns = [];
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { /* erster Start */ }
    const side = (o) => ({ x: num(o && o.x) ? o.x : 0, y: num(o && o.y) ? o.y : 0, z: num(o && o.z) ? o.z : 0 });
    const b = { on: d.on === true, art: d.art === 'B' ? 'B' : 'A', adj: { L: side(d.adj && d.adj.L), R: side(d.adj && d.adj.R), W: side(d.adj && d.adj.W) }, feld: ['own', 'peek', 'off'].indexOf(d.feld) >= 0 ? d.feld : 'own', page: PAGES.some((p) => p[0] === d.page) ? d.page : 'reifen', peek: 0, sch: new F.Schemes(d.sch), edit: 'alle', mode: null, speed: null, test: 0, line: false, saved: true, onChange: (f) => fns.push(f) };
    const changed = () => fns.forEach((f) => f());
    let saveT = null, feld = null, feldKey = '', last = {}, look = null, applyT = null;
    const save = () => {
        clearTimeout(saveT);
        saveT = setTimeout(() => {
            if (!file) return;
            try { fs.writeFileSync(file + '.tmp', JSON.stringify({ on: b.on, art: b.art, adj: b.adj, feld: b.feld, page: b.page, sch: b.sch.json() })); fs.renameSync(file + '.tmp', file); b.saved = true; } catch (e) { log.warn('speichern: ' + e.message); b.saved = false; }
        }, 400);
    };
    b.parked = () => !num(b.speed) || b.speed <= PARKED;
    const cl = b.cl = new Cluster(log, changed);
    /** Was jetzt gilt: kurz nach einer Aenderung das bearbeitete Schema, sonst das des Fahrmodus. */
    b.current = () => (look && now() < look.till ? look.m : b.mode || 'alle');
    /** Das eigene Feld rechts: neues Bild nur, wenn sich ein Text aendert. */
    function box(accent) {
        const a = b.adj.W, z = 1 + a.z / 100, k = JSON.stringify(b.anz.rows(b.page)) + accent;
        if (!last.box || last.box.k !== k) last.box = { k, buf: b.anz.picture(b.page, accent) };
        return { x: Math.round(BOX.x + a.x), y: Math.round(BOX.y + a.y), w: Math.round(BOX.w * z), h: Math.round(BOX.h * z), img: last.box.buf };
    }
    function apply() {
        cl.step(b.peek > now() && b.test <= now() && !b.line);
        const opt = { adj: { L: b.adj.L, R: b.adj.R }, keepRed: settings.get('keepRed') !== false, small: settings.get('small') !== false }, k = JSON.stringify(opt);
        const base = (num(+settings.get('base')) ? +settings.get('base') : 10) / 255, test = b.test > now(), s = b.sch.get(b.current()), style = settings.get('ring') || 'glow';
        if (!test && !b.line && (!b.on || s.bmw)) { cl.show(null); return; }
        if (k !== feldKey) { feld = new M.Feld(opt); feldKey = k; last = {}; }
        const keep = (name, kk, make) => { if (!last[name] || last[name].k !== kk) last[name] = { k: kk, buf: make() }; return last[name].buf; };
        if (test) { cl.show({ tint: keep('tint', 'test', () => feld.tint(F.PRESETS[0], true, true, { L: PINK, R: PINK })), ring: null, glow: null, box: null, base, art: { L: 'A', R: 'B' } }); return; }
        const plain = !b.on || s.bmw, white = { von: '#ffffff', bis: '#ffffff', zahlen: '#ffffff' }, c = plain ? white : s;
        const ring = b.line ? { von: '#00ff00', bis: '#00ff00', zahlen: '#ffffff' } : style === 'glow' || style === 'full' ? c : null, rk = ring && F.key(ring);
        cl.show({
            tint: keep('tint', F.key(c) + style, () => feld.tint(c, style === 'full' || style === 'tint', style === 'full' || style === 'tint')),
            ring: ring ? keep('ring', rk, () => feld.ring(ring)) : null,
            glow: ring ? keep('glow' + (b.line ? 'L' : ''), 'x', () => feld.glow(b.line)) : null,
            box: plain || b.feld !== 'own' ? null : box(F.css(F.fade(c, 0.35))),
            base, art: { L: b.art, R: b.art },
        });
    }
    /** Mehrere Aenderungen kurz hintereinander gehen als eine auf den Tacho. */
    b.apply = () => { if (!applyT) applyT = setTimeout(() => { applyT = null; try { apply(); } catch (e) { log.error('anwenden', e); } }, 60); };
    b.anz = new Anzeige(signals, log, () => { if (b.on && b.feld === 'own') b.apply(); changed(); }, () => b.press());
    /** BC-Taste (oder Knopf in der App): naechste Seite, oder BMWs eigenes Feld kurz zeigen. */
    b.press = () => { if (b.feld === 'own') b.turn(PAGES[(PAGES.findIndex((p) => p[0] === b.page) + 1) % PAGES.length][0]); else if (b.feld === 'peek') b.look(); };
    b.turn = (p) => { b.page = p; b.apply(); save(); changed(); };
    b.look = () => { b.peek = now() + PEEK_MS; b.apply(); changed(); };
    b.setFeld = (f) => { b.feld = f; b.peek = 0; b.apply(); save(); changed(); };
    const touched = () => { look = { m: b.edit, till: now() + SHOW_MS }; b.apply(); save(); changed(); };
    b.change = (part, c) => { b.sch.change(b.edit, part, c); touched(); };
    b.preset = (p) => { b.sch.put(b.edit, p); touched(); };
    b.like = () => { b.sch.like(b.edit); touched(); };
    b.pick = (m) => { b.edit = m; look = { m, till: now() + SHOW_MS }; b.apply(); changed(); };
    b.toggle = () => { b.on = !b.on; b.test = 0; b.nope = false; touched(); };
    b.startTest = () => { if (!b.parked()) return; b.test = now() + TEST_MS; b.line = false; b.nope = false; b.apply(); changed(); };
    b.answer = (a) => { b.test = 0; b.nope = a === null; if (a) { b.art = a; b.on = true; } else b.on = false; log.info('Test: ' + (a || 'keine Seite gefaerbt')); touched(); };
    b.setLine = (v) => { b.line = v && b.parked(); b.apply(); changed(); };
    b.move = (sd, k, by) => { const a = b.adj[sd], m = sd === 'W' ? (k === 'z' ? 30 : 260) : k === 'z' ? 15 : 80; a[k] = Math.max(-m, Math.min(m, a[k] + by)); touched(); };
    b.reset = (w) => { b.adj = w ? { L: b.adj.L, R: b.adj.R, W: side() } : { L: side(), R: side(), W: b.adj.W }; touched(); };
    if (settings.onChange) settings.onChange(() => { b.apply(); changed(); });

    let setKey = '', tick = 0, was = false;
    const watch = (iface, h, o) => { let n = 0; const go = () => Promise.resolve().then(() => signals.watch(iface, '1', h, log, o)).then((r) => { if (r && r.error) throw new Error(r.error); }).catch((e) => { log.warn(iface + ': ' + (e && e.message || e)); if (n++ < 10) setTimeout(go, 3000 * n); }); go(); };
    watch('de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (v) => { const x = v && v.speedVehicleCentreOfGravity; if (num(x) && x < 65535) b.speed = x * 0.015625; } }, { pollMs: 2000 });
    watch('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: (v) => {
        const raw = v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v, m = F.modeOf(raw);
        if (!m || m === b.mode) return;
        log.info('Fahrmodus: ' + JSON.stringify(raw) + ' = ' + m); b.mode = m; look = null; b.apply(); changed();
    } });
    watchCondition(signals, log, (n) => cl.condition(n));
    setInterval(() => {
        const k = [settings.get('ring'), settings.get('keepRed'), settings.get('small'), settings.get('base')].join(), busy = b.test > now() || !!(look && now() < look.till) || b.peek > now();
        // Test und Justierlinie gehen beim Losfahren aus
        if (!b.parked() && (b.test || b.line)) { b.test = 0; b.line = false; b.apply(); changed(); }
        if (k !== setKey || was !== busy) { setKey = k; was = busy; b.apply(); changed(); }
        if (++tick % 10 === 0) cl.ask();
        if (tick % 60 === 4 && b.on && !b.anz.live.fresh('t', 120000)) b.anz.live.readTyres();
    }, 500);
    b.anz.start();
    b.apply();
    log.info('Tacho Farben, ' + (b.on ? 'an' : 'aus') + ', Art ' + b.art);
    return b;
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, log } = ctx, b = ctx.background || background(ctx);
        let page = 0, rendering = false, dirty = true, drawn = 0, sd = 'L';
        const redraw = () => { dirty = true; return null; }, act = (f) => () => { f(); return redraw(); };
        const lit = { literal: true }, mid = { literal: true, align: 'center' }, bold = { literal: true, align: 'center', font: 'bold' };

        const dot = (cv, x, y, r, c, on, key, run, h) => {
            cv.circle(x, y, r, c);
            if (on) { cv.arc(x, y, r + 3, r + 7, 0, 360, '#ffffff'); }
            if (cv.own) cv.target(x - 17, y - h, 34, 2 * h, act(run), key, r);
        };
        /** Kleiner Tacho in den Farben des Schemas, aus denselben Massen wie das Original. */
        function dash(cv, t, x0, y0, k, s, half) {
            const X = (x) => x0 + x * k, Y = (y) => y0 + y * k, keep = ctx.settings.get('keepRed') !== false, small = ctx.settings.get('small') !== false, style = ctx.settings.get('ring') || 'glow', grey = '#aab2bd';
            cv.roundRect(x0 - 8, y0 - 4, (half ? 790 : 1920) * k + 16, 690 * k, 10, '#05070b');
            const step = half ? 3 : 1;
            M.DIALS.forEach((d) => {
                if (half && d.k !== 'speedo') return;
                const p = M.GEOM[d.k].pts, plain = s.bmw || (d.small && !small) || style === 'off';
                for (let j = 0; j < p.length - 1; j += step) {
                    const i = Math.min(p.length - 1, j + step);
                    if (p[i][0] < d.s0 || p[j][0] > d.s1) continue;
                    const m = (p[i][0] + p[j][0]) / 2, red = d.red && m >= d.red[0] && m <= d.red[1];
                    const own = red && (keep || plain), c = own ? '#e02020' : plain ? grey : F.css(F.fade(s, M.share(d, m))), w = d.small ? 14 : 34;
                    if (!own && !plain && style !== 'tint') [[0.55, 1], [1, 0.4]].forEach((q) => { const A = inner(d.k, j, w * q[0] / 2 + 4), B = inner(d.k, i, w * q[0] / 2 + 4); cv.line(X(A[0]), Y(A[1]), X(B[0]), Y(B[1]), w * q[0] * k, withAlpha(c, q[1])); });
                    cv.line(X(p[j][1]), Y(p[j][2]), X(p[i][1]), Y(p[i][2]), Math.max(1.5, 7 * k), own || (!plain && (style === 'full' || style === 'tint')) ? c : plain ? grey : '#ffffff');
                }
                if (d.small || half) return;
                const n = M.GEOM[d.k].numerals, col = s.bmw ? '#ffffff' : s.zahlen;
                n.forEach((q, i) => { if (d.k === 'tach' || i % 2 === 0) cv.text(d.k === 'tach' ? q[0] : String(i * 30), X(q[1]), Y(q[2]) + 46 * k * 0.36, 46 * k, col, bold); });
            });
            if (half) { cv.text('0', X(577), Y(361) + 60 * k, 170 * k, s.bmw ? '#ffffff' : s.zahlen, bold); return; }
            cv.text('0', X(577), Y(361) + 35 * k, 100 * k, '#ffffff', bold); cv.text('P', X(1337), Y(361) + 35 * k, 100 * k, '#ffffff', bold);
        }
        /** Punkt i des Umrisses, d px nach innen. */
        function inner(k, i, d) { const p = M.GEOM[k].pts, a = p[Math.max(0, i - 1)], c = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(c[1] - a[1], c[2] - a[2]) || 1, sg = INNER[k]; return [p[i][1] - (c[2] - a[2]) / l * d * sg, p[i][2] + (c[1] - a[1]) / l * d * sg]; }
        const modes = (cv, t, w) => G.segment(cv, t, 24, 44, w, 48, F.MODES.map((m) => ({ label: m[1] + (b.mode === m[0] ? ' •' : ''), on: b.edit === m[0], key: 'm' + m[0], run: act(() => b.pick(m[0])) })));
        const power = (cv, t) => G.button(cv, t, 1396, 44, 180, 48, b.on ? 'An' : 'Aus', act(b.toggle), { primary: b.on, key: 'power' });

        function drawColours(cv, t) {
            const s = b.sch.get(b.edit), c = s.bmw ? { von: '', bis: '', zahlen: '' } : s, cx = 226, cy = 312;
            modes(cv, t, 1000);
            if (b.edit !== 'alle') G.button(cv, t, 1040, 44, 340, 48, b.sch.own[b.edit] ? 'Wieder wie Alle' : 'Gleich wie Alle', b.sch.own[b.edit] ? act(b.like) : null, { busy: !b.sch.own[b.edit], key: 'like' });
            power(cv, t);
            F.WHEEL.forEach((x, i) => { const a = i / F.WHEEL.length * 2 * Math.PI; dot(cv, cx + 172 * Math.sin(a), cy - 172 * Math.cos(a), 19, x, c.zahlen === x, 'z' + i, () => b.change('zahlen', x), 17); });
            cv.circle(cx, cy, 104, s.bmw ? '#ffffff' : s.zahlen); cv.circle(cx, cy, 98, '#0b0e13');
            cv.text('Zahlen', cx, cy - 10, 30, s.bmw ? '#ffffff' : s.zahlen, bold);
            G.button(cv, t, cx - 56, cy + 12, 112, 48, 'Weiss', act(() => b.change('zahlen', F.WHITE)), { key: 'zweiss' });
            [['von', 'Unten', 128], ['bis', 'Oben', 188]].forEach((r) => {
                cv.text(r[1], 470, r[2] + 9, 26, t.text, lit);
                F.ROW.forEach((x, i) => dot(cv, 578 + i * 40.6, r[2], 15, x, c[r[0]] === x, r[0] + i, () => b.change(r[0], x), 27));
            });
            dash(cv, t, 630, 232, 0.4, s);
        }
        function drawPresets(cv, t) {
            modes(cv, t, 1000); power(cv, t);
            const s = F.key(b.sch.get(b.edit));
            F.PRESETS.forEach((p, i) => {
                const x = 24 + (i % 4) * 390, y = 108 + Math.floor(i / 4) * 202, w = 380, on = F.key(p) === s;
                cv.roundRect(x, y, w, 192, 10, on ? '#ffffff24' : '#ffffff0d');
                if (on) cv.strokeRoundRect(x, y, w, 192, 10, 3, t.text);
                dash(cv, t, x + 100, y + 14, 0.2, p, true);
                cv.text(p.name, x + w / 2, y + 174, 24, t.text, mid);
                if (cv.own) cv.target(x, y, w, 192, act(() => b.preset(p)), 'p' + i, 10);
            });
        }
        /** [Text, Farbe] */
        function status(t) {
            const c = b.cl, s = b.sch.get(b.current());
            if (b.nope) return ['Färben geht auf diesem Tacho so nicht. Bitte Foto vom Test schicken.', t.warn];
            if (c.fault) return [c.fault, t.warn];
            if (!b.on) return ['Aus: BMW-Tacho', t.dim];
            if (s.bmw && c.state === 'aus') return ['In diesem Modus: BMW original', t.dim];
            if (b.peek > now()) return ['BMW-Tacho für ein paar Sekunden', t.dim];
            if (c.state === 'an') return ['Auf dem Tacho', '#2fd27a'];
            if (c.state === 'aus') return ['Wartet auf die Zündung', t.dim];
            if (c.state === 'verbindet') return ['Verbinde mit Cluster renderer. Ist er im Store installiert?', t.warn];
            return ['Wartet: der Tacho zeigt gerade etwas anderes' + (c.reason ? ' (' + c.reason.slice(0, 40) + ')' : ''), t.warn];
        }
        function drawBox(cv, t) {
            const a = b.adj.W, sch = b.sch.get(b.current()), left = Math.max(0, Math.ceil((b.peek - now()) / 1000));
            const line = (x, y, l, c) => l.forEach((q, i) => cv.text(q, x, y + i * 29, 21, c || t.text, lit));
            G.panel(cv, t, 24, 44, 560, 468, 'Feld rechts im Tacho');
            [['own', 'Eigenes Feld', 'BC-Taste blättert'], ['peek', 'Feld von BMW', 'BC-Taste zeigt es für ein paar Sekunden'], ['off', 'Kein Feld', '']].forEach((q, i) => {
                G.button(cv, t, 48, 100 + i * 84, 512, 52, q[1], act(() => b.setFeld(q[0])), { primary: b.feld === q[0], key: 'f' + q[0] });
                if (q[2]) cv.text(q[2], 304, 173 + i * 84, 19, t.dim, mid);
            });
            line(48, 354, ['BMW schaltet sein rechtes Feld immer ab,', 'solange eine App auf den Tacho zeichnet.'], t.dim);
            G.button(cv, t, 48, 420, 512, 64, left ? 'BMW-Feld kommt gleich (' + left + ' s)' : 'BMW-Feld jetzt kurz zeigen', act(b.look), { busy: !!left, key: 'look' });
            G.panel(cv, t, 600, 44, 560, 468, 'Eigenes Feld');
            G.segment(cv, t, 624, 100, 512, 50, PAGES.map((p) => ({ label: p[1], on: b.page === p[0], key: 'p' + p[0], run: act(() => b.turn(p[0])) })));
            cv.roundRect(624, 166, 512, 216, 10, '#05070b');
            Anzeige.draw(cv, b.anz.rows(b.page), 640, 184, 1.4, sch.bmw ? '#ffffff' : F.css(F.fade(sch, 0.35)));
            line(624, 416, ['-- heisst: Das Auto hat den Wert noch nicht', 'gesendet. Reifen kommen oft erst beim Fahren.'], t.dim);
            cv.text('BC-Taste: ' + (b.anz.presses ? b.anz.presses + ' mal erkannt' : 'noch nicht erkannt'), 624, 488, 21, b.anz.presses ? '#2fd27a' : t.dim, lit);
            G.panel(cv, t, 1176, 44, 400, 468, 'Position');
            const mv = (x, y, label, k, by, key) => G.button(cv, t, x, y, 84, 60, label, act(() => b.move('W', k, by)), { key });
            mv(1284, 104, '', 'y', -6, 'wup'); mv(1192, 172, '', 'x', -6, 'wle'); mv(1376, 172, '', 'x', 6, 'wri'); mv(1284, 240, '', 'y', 6, 'wdo');
            [['up', 1326, 134], ['left', 1234, 202], ['right', 1418, 202], ['down', 1326, 270]].forEach((q) => { if (cv.own) arrow(cv, q[0], q[1], q[2], t.text); });
            cv.text(a.x + ' / ' + a.y, 1326, 209, 20, t.text, mid);
            mv(1476, 104, '+', 'z', 5, 'wzp'); mv(1476, 240, '-', 'z', -5, 'wzm'); cv.text((a.z > 0 ? '+' : '') + a.z + ' %', 1518, 209, 20, t.text, mid);
            G.button(cv, t, 1192, 316, 368, 52, 'Zurück', act(() => b.reset(true)), { key: 'wreset' });
            const l = b.cl.log2.slice(0, 2).map((q) => (q[1] + (q[2] ? ', ' + q[2] : '')).slice(0, 34));
            line(1192, 404, ['Wechsel in 1 min: ' + b.cl.flips()].concat(l), b.cl.flips() > 6 ? t.warn : t.dim);
        }
        function drawSetup(cv, t) {
            const park = b.parked(), test = b.test > now(), left = Math.max(0, Math.ceil((b.test - now()) / 1000)), a = b.adj[sd];
            G.panel(cv, t, 24, 44, 500, 468, '1. Test');
            const line = (x, y, l, c) => l.forEach((q, i) => cv.text(q, x, y + i * 30, 21, c || t.text, lit));
            if (test) {
                line(48, 118, ['Schau auf den Tacho: Welche Zahlen', 'sind jetzt pink? (' + left + ' s)']);
                G.button(cv, t, 48, 180, 452, 64, 'Beide Seiten oder nur links', act(() => b.answer('A')), { primary: true, key: 'ta' });
                G.button(cv, t, 48, 260, 452, 64, 'Nur rechts', act(() => b.answer('B')), { key: 'tb' });
                G.button(cv, t, 48, 340, 452, 64, 'Keine Seite', act(() => b.answer(null)), { key: 'tn' });
            } else {
                line(48, 118, ['Prüft, wie sich dein Tacho färben lässt.', 'Zündung an, das Auto steht. Danach', 'schaltet sich die App selbst ein.']);
                G.button(cv, t, 48, 220, 452, 72, park ? 'Test starten' : 'Nur im Stand', act(b.startTest), { primary: park, busy: !park, key: 'test' });
                const st = status(t); let w = [''];
                st[0].split(' ').forEach((q) => { const l = w[w.length - 1], n = l ? l + ' ' + q : q; if (cv.textWidth(n, 21, lit) > 440) w.push(q); else w[w.length - 1] = n; });
                line(48, 340, w.slice(0, 3), st[1]);
                line(48, 440, b.cl.others.length ? ['Zeichnet auch auf dem Tacho:', b.cl.others.slice(0, 2).join(', ').slice(0, 40)] : ['Farb-Art ' + b.art + ', Fahrmodus: ' + (b.mode ? F.MODES.filter((m) => m[0] === b.mode)[0][1] : 'noch nicht gemeldet')], t.dim);
            }
            G.panel(cv, t, 540, 44, 520, 468, '2. Ring ausrichten');
            G.segment(cv, t, 564, 100, 472, 50, [['L', 'Links'], ['R', 'Rechts']].map((q) => ({ label: q[1], on: sd === q[0], key: 's' + q[0], run: act(() => { sd = q[0]; }) })));
            const mv = (x, y, label, k, by, key) => G.button(cv, t, x, y, 92, 64, label, act(() => b.move(sd, k, by)), { key });
            mv(664, 166, '', 'y', -2, 'up'); mv(564, 238, '', 'x', -2, 'le'); mv(764, 238, '', 'x', 2, 'ri'); mv(664, 310, '', 'y', 2, 'do');
            [['up', 710, 198], ['left', 610, 270], ['right', 810, 270], ['down', 710, 342]].forEach((q) => { if (cv.own) arrow(cv, q[0], q[1], q[2], t.text); });
            cv.text('Zoom', 958, 196, 21, t.dim, mid); mv(912, 210, '+', 'z', 0.5, 'zp'); mv(912, 310, '-', 'z', -0.5, 'zm');
            cv.text((a.z > 0 ? '+' : '') + String(a.z).replace('.', ',') + ' %', 958, 300, 21, t.text, mid); cv.text(a.x + ' / ' + a.y, 710, 279, 21, t.text, mid);
            G.button(cv, t, 564, 392, 300, 60, b.line ? 'Linie aus' : park ? 'Grüne Hilfslinie' : 'Nur im Stand', act(() => b.setLine(!b.line)), { primary: b.line, busy: !park, key: 'line' });
            G.button(cv, t, 876, 392, 160, 60, 'Zurück', act(() => b.reset()), { confirm: true, key: 'reset' });
            cv.text('Die Linie soll genau auf dem Rand des Tachos liegen.', 800, 486, 20, t.dim, mid);
            G.panel(cv, t, 1076, 44, 500, 468, 'So geht es');
            line(1100, 118, ['Farben: Kreis für die Zahlen, zwei Reihen', 'für den Verlauf, unten und oben.', '', 'Oben wählst du den Fahrmodus. Alle gilt,', 'solange ein Modus nichts Eigenes hat.', 'Der Punkt zeigt den Modus, der gerade an ist.', '', 'Nadeln, Werte und Warnungen kommen', 'weiter direkt von BMW.', '', 'Unter Settings: Rand hell oder gefärbt,', 'rote Bereiche, Tank und Öl, Hintergrund.']);
            if (!b.saved) cv.text('Speichern hat nicht geklappt.', 1100, 496, 20, t.warn, lit);
        }
        const arrow = (cv, d, x, y, c) => { const v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[d], s = 14; cv.fill([[x + v[0] * s, y + v[1] * s], [x - v[0] * s * 0.6 + v[1] * s, y - v[1] * s * 0.6 + v[0] * s], [x - v[0] * s * 0.6 - v[1] * s, y - v[1] * s * 0.6 - v[0] * s]], c); };

        async function render() {
            if (rendering) return;
            rendering = true; dirty = false; drawn = Date.now();
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                [drawColours, drawPresets, drawBox, drawSetup][page](cv, t);
                const st = status(t);
                G.frame(cv, t, TABS, page, page === SETUP || !b.on ? [] : [{ text: st[1] === t.warn ? 'Siehe Einrichten' : st[0], color: st[1] }]);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }
        ctx.onTab((i) => { page = Math.max(0, Math.min(TABS.length - 1, i || 0)); if (b.line && page !== SETUP) b.setLine(false); return redraw(); });
        if (ctx.onLayout) ctx.onLayout(redraw);
        b.onChange(redraw);
        ctx.loop('MAIN', 10, () => (dirty || Date.now() - drawn >= (page >= 2 ? 1000 : 5000) || Date.now() < drawn ? render() : null));
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
