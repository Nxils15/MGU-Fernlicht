#!/usr/bin/env python3
"""Baut bank.s16 und bank.json (nur am PC; braucht numpy, scipy, ffmpeg):  python3 klang/bank.py

Alle Schlaege sind echte Aufnahmen, beide CC0 und als Einzelclips aus dem Projekt Jxstrr0/350Chev:
  bf*.mp3   "Car backfires, reverberant" von craigsmith, freesound.org/people/craigsmith/sounds/675723
  als*.mp3  "Car anti-lag (raw)" von modusmogulus, freesound.org/people/modusmogulus/sounds/797835
Hier wird geschnitten, die Tonhoehe geaendert und der leise Nachklang angehoben: ein nackter Schlag von 8 ms geht neben
Musik unter, auch wenn er voll ausgesteuert ist."""
import json, os, subprocess
import numpy as np
from scipy.signal import butter, sosfilt, resample_poly, find_peaks
SR = 48000; HERE = os.path.dirname(os.path.abspath(__file__))

def load(n):
    d = subprocess.run(['ffmpeg', '-v', 'error', '-i', os.path.join(HERE, n + '.mp3'), '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(d, np.float32).astype(float)
def f(x, kind, fr, o=2): return sosfilt(butter(o, fr, kind, fs=SR, output='sos'), x)
def onset(x, pk):
    e = np.abs(x); lo = max(0, pk - int(.012 * SR)); i = np.where(e[lo:pk] > .12 * e[pk])[0]; return max(0, lo + (i[0] if len(i) else 0) - int(.0015 * SR))
def pitch(x, k): n = int(len(x) / k); return np.interp(np.arange(n) * k, np.arange(len(x)), x)
def cut(x, a, dur, fade, hold):
    y = x[a:a + int(dur * SR)].copy(); n = len(y); i = int(.0008 * SR); y[:i] *= np.linspace(0, 1, i)
    y *= np.exp(-np.maximum(0, np.arange(n) / SR - hold) / fade); e = int(.008 * SR); y[-e:] *= np.linspace(1, 0, e); return y
def body(x, p):
    """Nachklang anheben: leise Stellen werden um p (0..1) naeher an die Spitze geholt"""
    e = np.sqrt(np.convolve(x ** 2, np.ones(288) / 288, 'same')); e = np.maximum(e / e.max(), .03); return x * e ** -p
def finish(x, bass, fr, drive):
    y = x + bass * f(x, 'low', fr); y = f(y, 'high', 45); y /= np.abs(y).max(); y = np.tanh(drive * y) / np.tanh(drive); return y / np.abs(y).max()

als = [load('als%d' % i) for i in range(1, 5)]; bf = [load('bf%d' % i) for i in range(1, 5)]; hits = []
for k, x in enumerate(als):
    s = np.convolve(np.abs(x), np.ones(96) / 96, 'same'); pk, _ = find_peaks(s, height=.18 * s.max(), distance=int(.014 * SR))
    hits += [(k, p - 60 + int(np.argmax(np.abs(x[max(0, p - 60):p + 60])))) for p in pk]
bank = {k: [] for k in ('pop', 'soft', 'bang', 'boom')}
for k, q in hits:
    x = f(als[k], 'low', 5200, 2); a = onset(x, q)
    for r in (1.0, .86, 1.13): bank['pop'].append(finish(body(pitch(cut(x, a, .11, .026, .010), r), .38), .7, 180, 1.7))
    for r in (.72, .60, .82): bank['soft'].append(finish(body(pitch(cut(f(x, 'low', 1700, 1), a, .11, .024, .010), r), .38), 1.3, 170, 1.7))
for x in bf:
    a = onset(x, int(np.argmax(np.abs(x[:int(.12 * SR)]))))
    for r in (1.0, .84, .70):
        bank['bang'].append(finish(pitch(cut(x, a, .30, .050, .020), r), 1.1, 170, 1.9)); bank['boom'].append(finish(pitch(cut(x, a, .60, .120, .040), r), 1.5, 140, 2.0))
data, ix, pos = [], {}, 0
for k, l in bank.items():
    ix[k] = []
    for y in l:
        y = resample_poly(np.concatenate([y, np.zeros(48)]), 1, 2); pcm = np.round(y / np.abs(y).max() * 32000).astype('<i2'); ix[k].append([pos, len(pcm)]); pos += len(pcm); data.append(pcm)
    print('%-5s %2d Stueck, Effektivwert der ersten 50 ms %.2f' % (k, len(l), np.mean([np.sqrt((y[:2400] ** 2).mean()) for y in l])))
out = os.path.dirname(HERE); open(os.path.join(out, 'bank.s16'), 'wb').write(np.concatenate(data).tobytes()); json.dump(ix, open(os.path.join(out, 'bank.json'), 'w'))
print(pos * 2 // 1024, 'KiB mono, 24 kHz')
