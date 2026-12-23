#!/usr/bin/env python3
"""Nachgebildeter CarPlay-Musikstrom fuer die Tests: ein SmartX-Ringpuffer als Datei, ein Schreiber (CarPlay) und ein
Leser (der Verstaerker). Schreibt mit, was der Leser hoert (heard.s16) und was CarPlay geschrieben hat (music.s16).
  carplay_sim.py <Ordner> <Sekunden> <Periode> <Perioden> <Format f|h|i> [Pause von] [Pause bis]
Liegt im Ordner eine Datei loop.s16 (mono, 48 kHz), ist das die Musik."""
import array, math, mmap, os, random, struct, sys, time
d, secs, per, num, code = sys.argv[1], float(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
pause = (float(sys.argv[6]), float(sys.argv[7])) if len(sys.argv) > 7 else (1e9, 1e9)
fmt, width = {'f': (1, 4), 'h': (2, 2), 'i': (3, 4)}[code]
n, off, base = per * num, 512, 4096
size = base + n * 2 * width
path = os.path.join(d, 'smartx_CarPlayMain_CF_48_STEREO_p_ringbuffer')
fd = os.open(path + '.neu', os.O_RDWR | os.O_CREAT); os.ftruncate(fd, size)
mm = mmap.mmap(fd, size); mm[64:80] = b'_ringBufferReal\0'
struct.pack_into('<9I4Bq', mm, off, per, num, 2, 0, 0, 0, fmt, width, 0, 1, 1, 0, 0, base - off - 40)
os.rename(path + '.neu', path)
planes = [memoryview(mm)[base + c * n * width: base + (c + 1) * n * width].cast(code) for c in (0, 1)]
put = lambda i, v: struct.pack_into('<I', mm, off + 4 * i, v)
unit = {'h': 1, 'i': 65536, 'f': 1 / 32768.0}[code]
conv = {'h': int, 'i': int, 'f': float}[code]
rnd = random.Random(1)
# laute, volle Musik: ein paar Toene und Rauschen, gerechnet auf Vorrat
loop = 48000
mus = array.array('h', [int(9000 * math.sin(2 * math.pi * 110 * i / 48000) + 6000 * math.sin(2 * math.pi * 523 * i / 48000) + rnd.uniform(-3000, 3000)) for i in range(loop)])
if os.path.exists(os.path.join(d, 'loop.s16')):
    mus = array.array('h', open(os.path.join(d, 'loop.s16'), 'rb').read()); loop = len(mus)
out, src = open(os.path.join(d, 'heard.s16'), 'wb'), open(os.path.join(d, 'music.s16'), 'wb')
r = w = lvl = 0; pos = 0; pend = []; t0 = time.monotonic(); k = 0
def read():
    global r, lvl
    L = [int(v / unit) for v in planes[0][r:r + per]]; R = [int(v / unit) for v in planes[1][r:r + per]]
    a = array.array('h', bytes(4 * per)); a[0::2] = array.array('h', L); a[1::2] = array.array('h', R); out.write(a.tobytes()); src.write(pend.pop(0))
    r = (r + per) % n; lvl -= per; put(4, r); put(8, lvl)
print('laeuft', flush=True)
while True:
    t = t0 + k * per / 48000.0; k += 1
    s = t - time.monotonic()
    if s > 0: time.sleep(s)
    if t - t0 > secs: break
    if pause[0] <= t - t0 < pause[1]:
        if lvl >= per: read()
        continue
    if lvl >= n // 2: read()
    m = [mus[(pos + i) % loop] for i in range(per)]; pos += per
    seg = array.array(code, [conv(v * unit) for v in m]); planes[0][w:w + per] = seg; planes[1][w:w + per] = seg
    b = array.array('h', bytes(4 * per)); b[0::2] = array.array('h', m); b[1::2] = array.array('h', m); pend.append(b.tobytes())
    w = (w + per) % n; lvl += per; put(5, w); put(8, lvl)
out.close(); src.close()
