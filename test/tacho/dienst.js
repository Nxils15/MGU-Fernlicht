'use strict';
/* node test/tacho/dienst.js - Tacho Test (tools/tacho-probe) gegen ein nachgebildetes systemctl. DIENST=<Datei>: andere Fassung. */
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { spawn } = require('child_process');
const D = process.env.DIENST || path.join(__dirname, '..', '..', 'tools', 'tacho-probe', 'tacho-probe.js');
let bad = 0, n = 0; const ok = (x, m) => { n++; if (!x) bad++; console.log((x ? 'ok   ' : 'FAIL ') + m); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
function box(kept) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-')), f = (x) => path.join(d, x);
    fs.mkdirSync(f('run'));
    // "da": der Renderer ist installiert; "klemmt": sein Neustart schlaegt fehl
    fs.writeFileSync(f('ctl'), '#!/bin/sh\necho "$1" >> ' + f('calls') + '\ncase "$1" in\n cat) [ -e ' + f('da') + ' ] || { echo fehlt >&2; exit 1; }; echo "# /etc/x"; echo "ExecStart=/opt/cluster-render";;\n restart) [ ! -e ' + f('klemmt') + ' ] || exit 1;;\nesac\n', { mode: 0o755 });
    if (kept) fs.writeFileSync(f('state.json'), JSON.stringify(kept));
    const o = { f, conf: () => { try { return fs.readFileSync(f('run/cluster-render.service.d/zz-tacho-probe.conf'), 'utf8'); } catch (e) { return ''; } }, calls: () => { try { return fs.readFileSync(f('calls'), 'utf8').split('\n'); } catch (e) { return []; } } };
    o.start = () => { o.p = spawn(process.execPath, [D], { env: Object.assign({}, process.env, { PROBE_RUN: f('run'), PROBE_SOCKET: f('s'), PROBE_STATE: f('state.json'), PROBE_SYSTEMCTL: f('ctl'), PROBE_AGAIN: '200,200,200,200,200,200,200,200' }), stdio: 'ignore' }); };
    o.ask = (m) => new Promise((r) => { const s = net.connect(f('s')); s.on('error', (e) => r({ error: e.message })); s.on('data', (x) => { s.destroy(); r(JSON.parse(String(x).split('\n')[0])); }); s.write(JSON.stringify(m) + '\n'); });
    return o;
}
(async () => {
    const K = { klass: 0, slot: '0x101' };
    let b = box(K); fs.writeFileSync(b.f('da'), ''); b.start(); await wait(700); ok(/panel_slot=0x101/.test(b.conf()), 'Start: gemerkter Platz eingestellt'); let m = await b.ask({ op: 'state' }); ok(m.ok && m.kept && m.slot === '0x101' && m.want && m.want.slot === '0x101', '     und gemeldet'); b.p.kill(); await wait(300); ok(!b.conf(), '     beim Beenden weggeräumt');
    b = box(K); b.start(); await wait(500); m = await b.ask({ op: 'state' }); ok(m.kept && m.slot === '0x203' && m.want && m.want.slot === '0x101', 'Renderer fehlt noch: sagt, was fehlt'); ok(b.calls().indexOf('restart') < 0, '     und fasst nichts an'); fs.writeFileSync(b.f('da'), ''); await wait(900); ok(/panel_slot=0x101/.test(b.conf()), 'FALL 3: Renderer kommt später: Platz wird nachgeholt'); b.p.kill();
    b = box(K); fs.writeFileSync(b.f('da'), ''); fs.writeFileSync(b.f('klemmt'), ''); b.start(); await wait(500); ok(!b.conf(), 'Neustart klemmt: normale Einstellung'); fs.unlinkSync(b.f('klemmt')); await wait(900); ok(/panel_slot=0x101/.test(b.conf()), 'FALL 3: danach nachgeholt');
    m = await b.ask({ op: 'reset' }); ok(m.ok && !m.kept && !m.want && !b.conf(), 'Zurück zur normalen Einstellung'); await wait(500); ok(!b.conf(), '     bleibt dabei'); b.p.kill();
    b = box(null); fs.writeFileSync(b.f('da'), ''); b.start(); await wait(500); ok(b.calls().indexOf('restart') < 0, 'nichts gemerkt: nichts geändert'); b.p.kill();
    console.log((n - bad) + ' von ' + n + ' ok'); process.exit(bad ? 1 : 0);
})();
