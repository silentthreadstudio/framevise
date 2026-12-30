"""Puts a song, a voice and effects together and measures the result. framevise python mix.py mix.json out.wav
mix.json: {"seconds": 42, "song": {"file": "song.wav", "from": 0, "db": -2}, "voice": {"file": "voice.wav", "at": 0},
 "holds": [[27.5, 30]],  silences: the song stops there, effects go on
 "sounds": [{"file": "click.wav", "at": 1.2, "over": 10, "pan": 0, "key": true}]}
Without a song, over compares the effects with each other: the same numbers, one fixed level.
over = how many dB louder than the song at that second (14 important, 10 normal, 7 small). key = the song steps aside. pan -1 to 1.
It also writes out-voice.wav, out-music.wav and out-effects.wav, each alone. Needs ffmpeg and numpy. Paths are read from the folder of mix.json."""
import json, os, re, subprocess as sp, sys
import numpy as np
R = 48000
def read(path, start=0.0, seconds=None):
    a = ['ffmpeg', '-nostdin', '-v', 'error', '-ss', str(start), '-i', path] + (['-t', str(seconds)] if seconds else []) + ['-ac', '2', '-ar', str(R), '-f', 'f32le', '-']
    return np.frombuffer(sp.run(a, capture_output=True, check=True, timeout=120).stdout, '<f4').reshape(-1, 2).astype(float)
def clear(x):  # what a phone plays: above about 315 Hz
    f = np.fft.rfft(x.mean(1)); f[np.fft.rfftfreq(len(x), 1 / R) < 315] = 0; return np.fft.irfft(f, len(x))
def level(x): return float(np.sqrt((clear(x) ** 2).mean()) + 1e-9) if len(x) > 32 else 1e-9
def smooth(g, down=.008, up=.2):  # goes down quickly, comes back slowly; works in steps of 1 ms
    s = g[::48].copy(); d, u = 1 - np.exp(-.001 / down), 1 - np.exp(-.001 / up)
    for i in range(1, len(s)): s[i] = s[i - 1] + (s[i] - s[i - 1]) * (d if s[i] < s[i - 1] else u)
    return np.interp(np.arange(len(g)), np.arange(len(s)) * 48, s)
def main(plan, out):
    P = json.load(open(plan)); here = os.path.dirname(os.path.abspath(plan)); n = int(P['seconds'] * R); at = lambda f: os.path.join(here, f)
    song = np.zeros((n, 2)); mix = np.zeros((n, 2)); room = np.ones(n)
    if 'song' in P:
        x = read(at(P['song']['file']), P['song'].get('from', 0), P['seconds'])[:n]; song[:len(x)] = x * 10 ** (P['song'].get('db', 0) / 20)
    for a, b in P.get('holds', []):  # 30 ms out, 5 ms in
        g = np.interp(np.arange(n) / R, [a - .03, a, b - .005, b], [1, 0, 0, 1]); song *= g[:, None]
    usual = level(song) if song.any() else .1
    for s in P.get('sounds', []):
        x = read(at(s['file'])); loud = np.abs(x).max(1); first = int(np.argmax(loud > loud.max() / 4)); lead = min(first, 96); x = x[first - lead:]  # the hit itself comes at `at`
        i = max(0, int(s['at'] * R) - lead); m = min(len(x), n - i)
        if m <= 0: print('left out, after the end:', s['file']); continue
        body = x[:min(m, int(.25 * R))]; around = max(level(song[i:i + int(.25 * R)]), usual * .35)
        p = s.get('pan', 0) * .7; x = x[:m] * (around * 10 ** (s.get('over', 10) / 20) / level(body)) * [np.sqrt(1 - p), np.sqrt(1 + p)]
        x *= min(1, .9 / np.abs(x).max()); mix[i:i + m] += x
        if s.get('key'): e = np.abs(x).max(1); k = max(0, i - int(.012 * R)); L = min(int(.18 * R), n - k); room[k:k + L] = np.minimum(room[k:k + L], 10 ** (-5 / 20))
    voice = np.zeros((n, 2))
    if 'voice' in P:
        v = read(at(P['voice']['file'])); i = int(P['voice'].get('at', 0) * R); m = min(len(v), n - i); voice[i:i + m] += v[:m]
        w = np.convolve(np.abs(v[:m]).max(1), np.ones(4800) / 4800, 'same') > .01; room[i:i + m] = np.where(w, np.minimum(room[i:i + m], 10 ** (P['voice'].get('duck', -9) / 20)), room[i:i + m])
    song = song * smooth(room)[:, None]; total = song + mix + voice; raw = out + '.f32'; total.astype('<f4').tofile(raw)
    src = ['-f', 'f32le', '-ar', str(R), '-ac', '2', '-i', raw]; ask = lambda i: sp.run(['ffmpeg', '-nostdin', '-hide_banner', *i, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True, timeout=300).stderr.split('Summary:')[-1]
    num = lambda t, k: float(re.search(k + r':\s+(-?[\d.]+|-inf)', t).group(1)); gain = P.get('lufs', -15) - num(ask(src), 'I')
    sp.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *src, '-af', f'volume={gain:.2f}dB,aresample=192000,alimiter=limit=0.79:attack=3:release=60:level=0:latency=1,aresample={R}', '-c:a', 'pcm_s24le', out], check=True, timeout=300); os.unlink(raw)
    for name, part in (('voice', voice), ('music', song), ('effects', mix)):  # each alone, at its level in the mix
        if part.any(): sp.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(R), '-ac', '2', '-i', '-', '-af', f'volume={gain:.2f}dB', '-c:a', 'pcm_s24le', f'{os.path.splitext(out)[0]}-{name}.wav'], input=part.astype('<f4').tobytes(), check=True, timeout=300)
    end = ask(['-i', out]); y = read(out); print(f"{len(y) / R:.2f} s, {num(end, 'I'):.1f} LUFS, peak {num(end, 'Peak'):.1f} dB" + (f", song sinks {-20 * np.log10(smooth(room).min()):.1f} dB at most" if song.any() else ', no song'))
    for a, b in P.get('holds', []): q = y[int((a + .05) * R):int((b - .05) * R)]; print(f'silence {a} to {b}: {20 * np.log10(np.sqrt((q ** 2).mean()) + 1e-9):.0f} dB')
if __name__ == '__main__': main(*sys.argv[1:3]) if len(sys.argv) == 3 else sys.exit(__doc__)
