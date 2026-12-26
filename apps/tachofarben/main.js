'use strict';
/**
 * Tacho Farben - faerbt den digitalen BMW-Tacho um: Verlauf links und rechts, Farbe der Zahlen, je Fahrmodus.
 * farben.js: Farben und Vorlagen; feld.js: was wohin kommt; cluster.js: der Weg auf den Tacho. Gelesen werden nur
 * Tempo (Test und Justieren nur im Stand), Fahrmodus und Fahrzeugzustand; an Steuergeraete geht nichts.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const qr = require('./kit/qr');
const condition = require('./kit/condition');
const { Zustand, Protokoll } = require('./zustand');
const F = require('./farben');
const M = require('./feld');
const { Cluster } = require('./cluster');
const VERSION = require('./kit/app-spec.json').version, code = { txt: '', q: null };
const { BcButton } = require('./bc');
const { Probe, label } = require('./probe');

const W = 1600, H = 520, TABS = ['Farben', 'Vorlagen', 'BMW-Feld', 'Einrichten'], SETUP = 3, PEEK_MS = 13000;
const INNER = { speedo: 1, tach: -1, fuel: -1, oil: 1 }, SHOW_MS = 8000, TEST_MS = 25000, PARKED = 3, WAIT_MS = 90000, FIRST_MS = 20000, PINK = '#ff00ff';
const num = (x) => typeof x === 'number' && isFinite(x);
const now = () => process.uptime() * 1000;

function background(bg) {
    const { settings, signals, log } = bg, file = bg.dataDir ? path.join(bg.dataDir, 'farben.json') : null, fns = [];
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { /* erster Start */ }
    const side = (o) => ({ x: num(o && o.x) ? o.x : 0, y: num(o && o.y) ? o.y : 0, z: num(o && o.z) ? o.z : 0 });
    const b = { on: d.on === true, art: ['A', 'B', 'C'].indexOf(d.art) >= 0 ? d.art : 'A', adj: { L: side(d.adj && d.adj.L), R: side(d.adj && d.adj.R) }, feld: d.feld === 'off' ? 'off' : 'peek', peek: 0, paint: null, platz: d.platz && typeof d.platz.slot === 'string' ? { slot: d.platz.slot, klass: +d.platz.klass || 0 } : null, sch: new F.Schemes(d.sch), edit: 'alle', mode: null, speed: null, test: 0, line: false, saved: true, onChange: (f) => fns.push(f) };
    const changed = () => fns.forEach((f) => f());
    let saveT = null, feld = null, feldKey = '', last = {}, look = null, applyT = null;
    const save = () => {
        clearTimeout(saveT);
        saveT = setTimeout(() => {
            if (!file) return;
            try { fs.writeFileSync(file + '.tmp', JSON.stringify({ on: b.on, art: b.art, adj: b.adj, feld: b.feld, sch: b.sch.json(), platz: b.platz })); fs.renameSync(file + '.tmp', file); b.saved = true; } catch (e) { log.warn('speichern: ' + e.message); b.saved = false; }
        }, 400);
    };
    b.parked = () => !num(b.speed) || b.speed <= PARKED;
    const sec = () => process.uptime(), prot = b.prot = new Protokoll(os.uptime(), sec()), note = (s) => prot.add(s, sec());
    const cl = b.cl = new Cluster(log, () => { note('Tacho ' + cl.state + (cl.reason ? ': ' + cl.reason : '') + (cl.belt && !cl.first ? ', BMW davor' : '')); if (cl.fault) note(cl.fault); changed(); });
    /**
     * Beim Hochfahren zeichnet der Cluster renderer erst auf 0x203, bis Tacho Test den gemerkten Platz eingestellt hat. Wer dort
     * schon zeichnet, nimmt BMWs rechtes Feld weg. Darum so lange warten, aber nicht ewig.
     */
    let waitTill = now() + (b.platz ? WAIT_MS : d.on === true && !('platz' in d) ? FIRST_MS : 0);
    b.waiting = () => b.paint === null && !!waitTill && now() < waitTill;
    const settle = (why) => { if (!waitTill) return; waitTill = 0; note(why); b.apply(); changed(); };
    /** Was jetzt gilt: kurz nach einer Aenderung das bearbeitete Schema, sonst das des Fahrmodus. */
    b.current = () => (look && now() < look.till ? look.m : b.mode || 'alle');
    function apply() {
        cl.arrow = settings.get('arrow') === true;
        cl.step(b.waiting() || b.paint === false || (b.paint === null && b.peek > now() && b.test <= now() && !b.line));
        const opt = { adj: { L: b.adj.L, R: b.adj.R }, keepRed: settings.get('keepRed') !== false, small: settings.get('small') !== false }, k = JSON.stringify(opt);
        const base = (num(+settings.get('base')) ? +settings.get('base') : 10) / 255, test = b.test > now(), s0 = b.sch.get(b.current()), s = b.paint !== null && s0.bmw ? F.PRESETS[0] : s0, style = settings.get('ring') || 'glow';
        if (!test && !b.line && b.paint === null && (!b.on || s.bmw)) { cl.show(null); return; }
        if (k !== feldKey) { feld = new M.Feld(opt); feldKey = k; last = {}; }
        const keep = (name, kk, make) => { if (!last[name] || last[name].k !== kk) last[name] = { k: kk, buf: make() }; return last[name].buf; };
        if (test) { cl.show({ tint: keep('tint', 'test', () => feld.tint(F.PRESETS[0], true, true, { L: PINK, R: PINK })), ring: null, glow: null, base, art: { L: 'A', R: 'B' } }); return; }
        const plain = b.paint === null && (!b.on || s.bmw), white = { von: '#ffffff', bis: '#ffffff', zahlen: '#ffffff' }, c = plain ? white : s;
        const ring = b.line ? { von: '#00ff00', bis: '#00ff00', zahlen: '#ffffff' } : style === 'glow' || style === 'full' ? c : null, rk = ring && F.key(ring);
        cl.show({
            tint: keep('tint', F.key(c) + style, () => feld.tint(c, style === 'full' || style === 'tint', style === 'full' || style === 'tint')),
            ring: ring ? keep('ring', rk, () => feld.ring(ring)) : null,
            glow: ring ? keep('glow' + (b.line ? 'L' : ''), 'x', () => feld.glow(b.line)) : null,
            base, art: { L: b.art, R: b.art }, mark: b.mark ? keep('mark', 'x', () => M.mark()) : null,
        });
    }
    /** Mehrere Aenderungen kurz hintereinander gehen als eine auf den Tacho. */
    b.apply = () => { if (!applyT) applyT = setTimeout(() => { applyT = null; try { apply(); } catch (e) { log.error('anwenden', e); } }, 60); };
    /** BC-Taste: BMWs eigenes Feld zeigen, solange geblaettert wird. Ist der Versuch gelungen, bleibt es ohnehin an. */
    b.bc = new BcButton(signals, log, () => { if (b.feld === 'peek' && b.on && !b.probe.kept && !b.probe.busy && cl.slot === '0x203') b.look(); });
    b.probe = new Probe({ log, change: changed, parked: () => b.parked(), kept: (k, there) => {
        const old = JSON.stringify(b.platz); b.platz = k; if (JSON.stringify(k) !== old) save();
        note('Tacho Test: ' + (k ? label(k) + (there ? '' : ' noch nicht da') : 'nichts gemerkt'));
        if (!k || there) settle(k ? 'Platz da' : 'normaler Platz');
    }, shown: () => cl.state === 'an' && !cl.belt && (!cl.over || cl.isFront), slot: (s) => cl.place(s), art: (v) => { if (v) { b.art = v; b.apply(); save(); } return b.art; }, at: () => cl.slot, mark: (on) => { b.mark = on; b.apply(); }, status: () => cl.text(), paint: (on) => { b.paint = on; b.peek = 0; b.test = 0; b.line = false; if (on === null && b.probe.kept) b.on = true; b.apply(); save(); changed(); } });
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
    b.move = (sd, k, by) => { const a = b.adj[sd], m = k === 'z' ? 15 : 80; a[k] = Math.max(-m, Math.min(m, a[k] + by)); touched(); };
    b.reset = () => { b.adj = { L: side(), R: side() }; touched(); };
    if (settings.onChange) settings.onChange(() => { b.apply(); changed(); });

    let setKey = '', tick = 0, was = false;
    const watch = (iface, h, o, got) => { let n = 0; const go = () => Promise.resolve().then(() => signals.watch(iface, '1', h, log, o)).then((r) => { if (r && r.error) throw new Error(r.error); if (got) got(r); }).catch((e) => { log.warn(iface + ': ' + (e && e.message || e)); if (n++ < 10) setTimeout(go, 3000 * n); }); go(); };
    watch('de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (v) => { const x = v && v.speedVehicleCentreOfGravity; if (num(x) && x < 65535) { b.speed = x * 0.015625; zu.speed(b.speed, sec()); } } }, { pollMs: 2000 });
    watch('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: (v) => {
        const raw = v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v, m = F.modeOf(raw);
        if (!m || m === b.mode) return;
        log.info('Fahrmodus: ' + JSON.stringify(raw) + ' = ' + m); b.mode = m; look = null; b.apply(); changed();
    } });
    const zu = b.zustand = new Zustand((n) => { log.info('Zustand ' + n); cl.condition(n); }, note), states = {};
    condition.FIELDS.forEach((f) => { states[f] = (v) => zu.feed(f, v, sec()); });
    let car = null;
    watch(condition.IFACE, states, undefined, (r) => { car = r; });
    // Steht der Zustand auf aus, selbst nachlesen: die Meldung kann beim Hochfahren verloren gegangen sein
    const reread = () => { if (!car || !car.proxy || !car.proxy.getValue) return; condition.FIELDS.forEach((f) => Promise.resolve().then(() => car.proxy.getValue(f, 3000)).then(states[f]).catch(() => {})); };
    setInterval(() => {
        const k = [settings.get('ring'), settings.get('keepRed'), settings.get('small'), settings.get('base'), settings.get('arrow')].join(), busy = b.test > now() || !!(look && now() < look.till) || b.peek > now();
        if (b.probe.busy) changed();
        // Test und Justierlinie gehen beim Losfahren aus
        if (!b.parked() && (b.test || b.line)) { b.test = 0; b.line = false; b.apply(); changed(); }
        if (k !== setKey || was !== busy) { setKey = k; was = busy; b.apply(); changed(); }
        zu.tick(sec());
        if (waitTill && now() >= waitTill) settle('Platz kam nicht, zeichne normal');
        if (++tick % 10 === 0) { cl.ask(); b.probe.again(); if (zu.off) reread(); }
    }, 500);
    b.bc.start(); b.probe.connect();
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
                    const own = red && (keep || plain), f = plain ? grey : F.css(F.fade(s, M.share(d, m))), c = own ? '#e02020' : f, w = d.small ? 14 : 34;
                    if (!(own && d.small) && !plain && style !== 'tint') [[0.55, 1], [1, 0.4]].forEach((q) => { const A = inner(d.k, j, w * q[0] / 2 + 4), B = inner(d.k, i, w * q[0] / 2 + 4); cv.line(X(A[0]), Y(A[1]), X(B[0]), Y(B[1]), w * q[0] * k, withAlpha(f, q[1])); });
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
            if (b.probe.busy) return ['Versuch läuft', t.dim];
            if (b.waiting()) return ['Wartet auf den gemerkten Platz im Tacho', t.dim];
            if (b.peek > now()) return ['BMW-Tacho für ein paar Sekunden', t.dim];
            if (c.belt && !c.first && c.state !== 'verbindet') return ['Pause: BMW zeigt dort gerade etwas (Gurt oder Pfeil)', t.dim];
            if (c.state === 'an') return ['Auf dem Tacho', '#2fd27a'];
            if (c.state === 'aus') return ['Wartet auf die Zündung', t.dim];
            if (c.state === 'verbindet') return ['Verbinde mit Cluster renderer. Ist er im Store installiert?', t.warn];
            return ['Wartet: der Tacho zeigt gerade etwas anderes' + (c.reason ? ' (' + c.reason.slice(0, 40) + ')' : ''), t.warn];
        }
        /** Das Ergebnis als QR-Code: ein Foto davon ist auch im Dunkeln lesbar. */
        const c0 = () => (b.on ? 'an' : 'aus') + ', ' + b.cl.state + ', ' + b.cl.slot + ', Z' + b.zustand.said;
        function drawCode(cv, t, p) {
            const has = !p.busy, txt = has ? 'Tacho Farben ' + VERSION + '\n' + (p.results.length > 1 ? p.report() : b.prot.text() + '\nJetzt: ' + c0()) : '';
            G.panel(cv, t, 660, 44, 440, 468, 'Ergebnis fürs Handy');
            if (!has) { ['Nach der Suche steht hier ein', 'QR-Code. Mit der Handykamera', 'scannen oder abfotografieren.'].forEach((q, i) => cv.text(q, 684, 118 + i * 29, 21, t.dim, lit)); return; }
            if (code.txt !== txt) { code.txt = txt; try { code.q = qr.encode(Buffer.from(txt, 'utf8'), { ecl: 'L' }); } catch (e) { code.q = null; } }
            const q = code.q; if (!q) return;
            const sc = cv.textScale || 1, n = q.size + 8, dev = Math.max(1, Math.floor(392 * sc / n)), side = dev * n / sc, ox = Math.round((880 - side / 2) * sc), oy = Math.round((302 - side / 2) * sc);
            cv.fillRect(ox / sc, oy / sc, side, side, '#ffffff');
            for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size;) {
                if (!q.get(x, y)) { x++; continue; }
                let e = x; while (e < q.size && q.get(e, y)) e++;
                cv.fillRect((ox + (x + 4) * dev) / sc, (oy + (y + 4) * dev) / sc, (e - x) * dev / sc, dev / sc, '#000000'); x = e;
            }
        }
        function drawBox(cv, t) {
            const p = b.probe, park = b.parked(), left = Math.max(0, Math.ceil((b.peek - now()) / 1000));
            const line = (x, y, l, c, z) => l.forEach((q, i) => cv.text(q, x, y + i * (z ? 27 : 29), z || 21, c || t.text, lit));
            G.panel(cv, t, 24, 44, 620, 468, 'BMW-Feld neben den Farben behalten');
            if (p.ask) {
                line(48, 118, [p.ask.name + ': Schau jetzt auf den Tacho.', 'Drück auch mal BC. Sind die Farben, rechts das', 'BMW-Feld und oben das M-Logo da? (' + Math.max(0, Math.ceil((p.ask.till - Date.now()) / 1000)) + ' s)']);
                G.button(cv, t, 48, 208, 572, 64, 'Alles da, auch das M-Logo', act(() => p.answer('all')), { primary: true, key: 'pja' });
                G.button(cv, t, 48, 282, 572, 60, 'Nur das M-Logo fehlt', act(() => p.answer('logo')), { key: 'plogo' });
                G.button(cv, t, 48, 352, 572, 60, 'Farben fehlen', act(() => p.answer('field')), { key: 'pfeld' });
                G.button(cv, t, 48, 422, 572, 60, 'BMW-Feld fehlt oder sieht falsch aus', act(() => p.answer('no')), { key: 'pnein' });
            } else if (p.look) {
                line(48, 118, [p.look.name + ' liegt jetzt auf dem Tacho (' + Math.max(0, Math.ceil((p.look.till - Date.now()) / 1000)) + ' s)', '1. Den ganzen Tacho fotografieren.', '2. Fertig drücken. Das Foto in den Chat schicken.', 'Fehlt etwas von BMW? Schreib es dazu.']);
                G.button(cv, t, 48, 250, 572, 76, p.look.mark ? 'Messbild aus' : 'Messbild an', act(() => p.setMark(!p.look.mark)), { primary: true, key: 'pmark' });
                G.button(cv, t, 48, 344, 572, 72, 'Fertig', act(() => { p.look.over = true; }), { key: 'pdone' });
            } else if (p.busy) {
                line(48, 118, ['Läuft: ' + p.step, 'Der Tacho kann dabei kurz flackern oder neu', 'starten. Bitte stehen bleiben.']);
                G.button(cv, t, 48, 320, 572, 72, 'Abbrechen', act(() => p.stop()), { key: 'pstop' });
            } else {
                line(48, 118, p.kept ? ['Farben und BMW-Feld laufen zusammen. Fehlt das', 'M-Logo, such weiter: Auto steht, Zündung an, alle', 'angeschnallt, Türen zu, Navigation aus, rechts eine', 'BMW-Seite. Findet sich nichts, bleibt alles wie jetzt.'] : ['Zeichnet die Farben auf einem anderen Platz, bei dem', 'BMWs Feld stehen bleibt. Vorher: Auto steht, Zündung', 'an, angeschnallt, Navigation aus, und rechts ist mit', 'der BC-Taste eine BMW-Seite eingeblendet.']);
                G.button(cv, t, 48, 246, 572, 76, !p.up ? 'Erst Tacho Test installieren' : p.old() ? 'Erst Tacho Test aktualisieren' : !park ? 'Nur im Stand' : p.kept ? 'M-Logo suchen' : 'Versuch starten', p.up && park && !p.old() ? act(() => p.run()) : null, { primary: p.up && park && !p.old(), busy: !p.up || !park || p.old(), key: 'prun' });
                if (p.kept) G.button(cv, t, 48, 332, 572, 48, 'Zurück zur normalen Einstellung', act(() => p.reset()), { confirm: true, key: 'preset' });
                if (p.kept && p.up && park && !p.old()) {
                    cv.text('Ansehen:', 48, 422, 21, t.dim, lit);
                    ['104', '102', '101'].forEach((n, i) => G.button(cv, t, 164 + i * 156, 390, 144, 48, 'Platz ' + n, act(() => p.view({ slot: '0x' + n, klass: 0 })), { key: 'pv' + n }));
                }
            }
            const good = '#2fd27a', bad = /^Kein|Abge|fehl|nicht|Erst|Rechts/.test(p.end);
            if (!p.ask && !p.busy) {
                if (p.kept) line(48, 466, ['BMW-Feld bleibt an (' + label(p.kept) + ')'], good);
                if (p.end) line(48, p.kept ? 494 : 436, [p.end.slice(0, 62)], bad ? t.warn : t.dim);
            }
            if (p.kept || b.platz || p.busy || p.results.length) drawCode(cv, t, p); else {
            G.panel(cv, t, 660, 44, 440, 468, 'Bis dahin: BC-Taste');
            G.button(cv, t, 684, 100, 392, 56, 'Zeigt das BMW-Feld', act(() => b.setFeld('peek')), { primary: b.feld === 'peek', key: 'fpeek' });
            G.button(cv, t, 684, 168, 392, 56, 'Macht nichts', act(() => b.setFeld('off')), { primary: b.feld === 'off', key: 'foff' });
            line(684, 262, ['Beim Druck auf BC gehen die Farben', 'aus und BMWs Feld kommt. Etwa 10 s', 'nach dem letzten Druck kommen die', 'Farben wieder.'], t.dim);
            G.button(cv, t, 684, 396, 392, 60, left ? 'BMW-Feld (' + left + ' s)' : 'Jetzt zeigen', p.busy ? null : act(b.look), { busy: !!left || p.busy, key: 'look' });
            cv.text('BC-Taste: ' + (b.bc.count ? b.bc.count + ' mal erkannt' : 'noch nicht erkannt'), 684, 490, 20, b.bc.count ? '#2fd27a' : t.dim, lit);
            }
            G.panel(cv, t, 1116, 44, 460, 468, 'Ergebnis');
            if (!p.results.length) line(1140, 118, ['Noch kein Versuch.'], t.dim);
            p.results.slice(-12).forEach((r, i) => {
                const plain = /^(Ohne|Vorher|Danach)/.test(r.name);
                const y = 112 + i * 32, own = { all: 'alles da', logo: 'ohne M-Logo', field: 'ohne Farben', no: 'passt nicht', zeit: 'keine Antwort' }[r.say];
                cv.text(r.name, 1140, y, 19, t.text, lit); cv.text(own || (plain ? '' : r.ours && /^Ansicht/.test(r.name) ? 'war zu sehen' : r.ours ? (r.field ? 'schau auf den Tacho' : 'BMW-Feld aus') : 'zeigt nichts'), 1370, y, 19, r.say === 'all' || r.say === 'logo' ? good : t.dim, lit);
            });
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
