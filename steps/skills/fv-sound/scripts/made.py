"""Small sounds made from numbers. framevise python made.py click out.wav [pitch] [body]   kinds: click thump bell drop gulp pluck
Needs numpy. In your own script: from made import click, thump, bell, drop, gulp, pluck, resonance, noise, save"""
import sys, wave
import numpy as np
R = 48000
def _t(s): return np.arange(int(R * s)) / R
def _noise(n, seed=7): return np.random.default_rng(seed).normal(size=n)
def click(pitch=1.0, body=0.0):
    """Two hard things meet. body 0 = small and light, 1 = heavy."""
    t = _t(.22); x = sum(a * np.sin(2 * np.pi * f * pitch * t) * np.exp(-d * t) for f, a, d in ((1450, .6, 95), (2380, .8, 140), (3650, .45, 190), (5200, .25, 260)))
    x = x + _noise(len(t)) * np.exp(-t * 900) * .7
    return x + body * (np.sin(2 * np.pi * (95 * t + 22 * (1 - np.exp(-t * 40)) / 40)) * np.exp(-t * 24) * 1.6 + np.sin(2 * np.pi * 310 * t) * np.exp(-t * 55) * .7)
def thump(pitch=1.0, body=1.0):
    """Something heavy lands. body adds the scrape above it, so that a phone can play it."""
    t = _t(.5); x = np.sin(2 * np.pi * pitch * (52 * t + 60 * (1 - np.exp(-t * 30)) / 30)) * np.exp(-t * 9)
    n = np.convolve(_noise(len(t)), np.ones(12) / 12, 'same'); return x + body * n * np.exp(-t * 45)
def bell(pitch=1.0, body=0.0):
    """Metal rings. Partials of a real bell; pitch 1 = A4 (440 Hz)."""
    t = _t(2.4); return sum(a * np.sin(2 * np.pi * 440 * pitch * f * t) * np.exp(-d * t) for f, a, d in ((.5, .35, 1.4), (1, 1, 1.9), (1.19, .5, 2.4), (1.5, .3, 3), (2, .6, 3.4), (2.74, .25, 5), (4.07, .15, 8)))
def drop(pitch=1.0, body=0.0):
    """A drop falls into something: a tone that rises while it dies."""
    t = _t(.16); return np.sin(2 * np.pi * pitch * (620 * t + 2400 * t * t)) * np.exp(-t * 32) * np.minimum(1, t * 900)
def noise(seconds, seed=7): return np.random.default_rng(seed).normal(size=int(R * seconds))
def resonance(x, hz, sharp=6):
    """Noise through a mouth, a pipe, a bottle. hz is a number, or one for each sample: rising is sucking in, falling is letting go."""
    y = np.zeros(len(x)); a = b = 0.; w = 2 * np.sin(np.pi * np.broadcast_to(hz, len(x)) / R)
    for i in range(len(x)): a += w[i] * b; b += w[i] * (x[i] - a - b / sharp); y[i] = b
    return y
def gulp(pitch=1.0, body=0.0):
    """A swallow: the tone falls quickly and comes back."""
    t = _t(.2); f = pitch * np.where(t < .055, 520 - 5200 * t, 234 + 3000 * np.maximum(0, t - .055)); p = 2 * np.pi * np.cumsum(f) / R
    return (np.sin(p) + .35 * np.sin(2 * p) + .18 * np.sin(3 * p)) * np.minimum(1, t / .006) * np.exp(-t * 17)
def pluck(pitch=1.0, body=0.0):
    """A small wooden note. pitch 1 = D4; for a scale use 2 ** (n / 12) with n = 0 2 4 7 9 12."""
    t = _t(.9); f = 293.66 * pitch; return np.minimum(1, t / .003) * (np.sin(2 * np.pi * f * t) * np.exp(-7 * t) + .45 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-26 * t) + .2 * np.sin(4 * np.pi * f * t) * np.exp(-12 * t))
def save(x, path, peak=.8):
    x = np.asarray(x) / np.abs(x).max() * peak; k = min(24, len(x)); x[:k] *= np.linspace(0, 1, k); f = min(480, len(x)); x[-f:] *= np.linspace(1, 0, f)
    with wave.open(path, 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(R); w.writeframes((x * 32767).astype('<i2').tobytes())
if __name__ == '__main__':
    a = sys.argv[1:]
    if len(a) < 2 or a[0] not in ('click', 'thump', 'bell', 'drop', 'gulp', 'pluck'): sys.exit(__doc__)
    save(globals()[a[0]](*map(float, a[2:])), a[1])
