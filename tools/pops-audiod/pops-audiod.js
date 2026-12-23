'use strict';
/**
 * pops-audiod - der Tondienst der App Pops. Laeuft als Dienst auf der Headunit (deren Node 8) und nimmt ueber einen
 * Unix-Socket Fahrdaten und Einstellungen der App an. Eine JSON-Nachricht je Zeile:
 *   App -> Dienst   { op: 'config', cfg: { on, style, level, wide, shift } }   { op: 'params', rpm, throttle, torque }   { op: 'test' }   { op: 'look' }
 *   Dienst -> App   { op: 'status', version, music, mixing, error, ... } bei Aenderungen und jede Sekunde
 * Aufbau nach iconix-audiod.js von Sound Drive (MIT, siehe NOTICE).
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const { Engine } = require('./engine');

const VERSION = '1.0.0';
const SOCKET = process.env.POPS_SOCKET || '/run/pops-audiod/audiod.sock';
const MAX_CLIENTS = 8;
const log = (m) => console.log('pops-audiod: ' + m);

const clients = new Set();
let last = '', lastAt = 0;
const engine = new Engine({ log, onStatus: () => send(false) });

function send(always) {
    if (!clients.size) return;
    const line = JSON.stringify(Object.assign({ op: 'status', version: VERSION }, engine.status())) + '\n', t = Date.now();
    if (!always && (line === last || Math.abs(t - lastAt) < 100)) return;
    last = line; lastAt = t;
    clients.forEach((c) => { if (c.writableLength === undefined || c.writableLength < 65536) c.write(line); });
}
function message(m) {
    if (!m || typeof m !== 'object') return;
    if (m.op === 'params') engine.params(m);
    else if (m.op === 'config') engine.configure(m.cfg);
    else if (m.op === 'test') engine.test();
    else if (m.op === 'look') engine.look();
}

try { fs.mkdirSync(path.dirname(SOCKET), 0o755); } catch (e) { /* gibt es schon */ }
try { fs.unlinkSync(SOCKET); } catch (e) { /* gab keinen */ }
const server = net.createServer((s) => {
    if (clients.size >= MAX_CLIENTS) { s.destroy(); return; }
    clients.add(s); s.setEncoding('utf8');
    let rx = '';
    s.on('data', (d) => {
        rx += d;
        for (let i = rx.indexOf('\n'); i >= 0; i = rx.indexOf('\n')) {
            const line = rx.slice(0, i); rx = rx.slice(i + 1);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { continue; }
            try { message(m); } catch (e) { log('Nachricht: ' + (e && e.message)); }
        }
        if (rx.length > 8192) rx = '';
    });
    s.on('error', () => {}); s.on('close', () => clients.delete(s));
    last = ''; lastAt = 0; send(true);
});
server.on('error', (e) => { log('Socket: ' + e.message); process.exit(1); });
server.listen(SOCKET, () => {
    // die App laeuft ohne Root
    try { fs.chmodSync(SOCKET, 0o666); } catch (e) { log('chmod: ' + e.message); }
    log(VERSION + ' lauscht auf ' + SOCKET);
});
engine.start();
setInterval(() => send(true), 1000);
setInterval(() => { if (engine.looking) send(false); }, 200);     // Seite offen: Anzeige laeuft mit
const end = () => { engine.stop(); try { fs.unlinkSync(SOCKET); } catch (e) { /* egal */ } setTimeout(() => process.exit(0), 700); };
process.on('SIGTERM', end); process.on('SIGINT', end);
