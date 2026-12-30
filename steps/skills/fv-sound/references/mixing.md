# Mixing with ffmpeg
*Tried with 9.1. It is a tool the user has or installs; look at the current documentation for filters that are not here.*

`framevise python scripts/mix.py mix.json out.wav` does all of this. Read on when it does not fit.

**Keep the parts.** The script also writes `out-voice.wav`, `out-music.wav` and `out-effects.wav`: each alone, as long as the film, at its level in the mix. They go on the sheet of the film as `sounds`, so that the user can hear and mute them in the app. If you mix another way, make them too.

## Loudness
- Level of a sound: compare it with the song at that second, above 315 Hz, because a phone plays little below. An important one 13 to 15 dB over the song there, a normal one 10, a small one 7.
- The whole film: about -14 to -16 LUFS for a feed, peaks under -1.5 dB. Measure with `ebur128=peak=true`. One plain gain, then a limiter.

## What cost us time
- **`amix` makes everything quieter** with each input. Always `normalize=0`.
- **`alimiter` turns the whole thing up again.** Always `level=0`.
- **`afir` (a room) gives no dry sound.** Keep the dry one on its own way and add them.
- **Very large graphs lose sounds without an error.** Build small ones and compare the length and the last sound.
- **The song sinks too far** if the effects push it down with a low threshold. `sidechaincompress` with `mix=0.5` keeps half the song untouched.
- **Give the push 10 ms head start,** and the song has made room when the hit comes.
- **AAC:** one encoder hung in our use; `aac_at` on a Mac worked. Put a time limit on every call.
- **Archive recordings have voices and test tones** at their start and end. Look at the waveform before you cut.
- **"Free" on a page can be wrong.** The licence file in the download counts. Keep it with the sound.

## Check
Attack times against the picture's (under 10 ms). How far the song sinks and for how long. The silences: under -50 dB. The first and last half second. Then a person's ears.
