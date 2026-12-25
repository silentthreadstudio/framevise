# Music: two songs or two scores, measured, on the picture's times

## Two prompts with five parts

Example: a 30 s film in which a seed breaks through a pavement. Song A:

```text
Small warm instrumental for a short drawn film. Solo marimba, pizzicato cello and one soft floor tom.
Exactly 92 BPM, 4/4, steady. 0-6 s: marimba alone, two notes, much space. 6-16 s: the cello joins and
the pattern climbs, one note higher each bar. 16-17 s: everything stops. 17 s: one deep tom hit with the
full chord. 17-26 s: open and light, the same melody, fuller. 26-30 s: marimba alone again, one last
note that rings. Close and dry, with room for a speaking voice: no melody in the middle range while it
climbs. No vocals, no synth pads, no drum kit, no risers, no cinematic booms, no room noise, no crackle.
```

Song B is the same text with other instruments, and nothing else changed: "Solo nylon guitar, bass
clarinet and hand claps", "guitar alone", "one deep clap". Keep each prompt in a text file beside its
song.

The user makes the songs with their own music tool, or gives you two that they may use. Add each:

```sh
{{profile.cli.name}} asset add song-a.wav --id song-a --capability music --licence "<as stated there>" --json
```

Ask the user to listen and pick. Then name it in `film.json`: `"sound": { "music": { "asset": "song-a" } }`.

## No music tool: a score made in code

[score.mjs](../scripts/score.mjs) writes a score in one key and tempo: a pattern that swells, true
silence, one hit, an ending. It runs with `node` alone and takes its times from `cues.json`, the same
list as the picture. It fits a **drawn, short or counting film** (about 60 s at most). For feeling,
dance or a sung line a real song is better: say so, and that this score is simple.

Copy it into the film folder. Under `SCORE` set the tempo, key and scale, point `PEAK` at your cue
(`cue("<scene>", "<cue>", <second>)`), and fill `COUNT` if the film counts. Then make two that differ
in instrument, and let the user pick:

```sh
{{profile.cli.name}} cues build --json
node score.mjs score-a.wav pluck
node score.mjs score-b.wav bell
{{profile.cli.name}} asset add score-a.wav --id score-a --capability music --licence "made for this film" --json
```

Name the picked one in `sound.music`, as above. A time that moves means: `cues build`, run it again,
and add the new file under a new id.

## Measure the take

Copy [take.mjs](../scripts/take.mjs) outside the scene folders and run it on each song. It needs ffmpeg.

```sh
node take.mjs song-a.wav
```

```text
length 10.00 s
level of each second, dB: -18 -18 -18 -18 -117 -105 -18 -18 -18 -18
holes (under -50 dB for 0.3 s or more): 3.76-6.00
hits, s: 0.00 0.50 1.00 1.50 2.00 2.50 3.00 3.50 6.00 6.50 7.00 7.50 8.00 8.50 9.00 9.50
tempo about 120 beats a minute (the true one may be half, double, 2/3 or 3/2 of it)
```

- **hits** are the beats you can land on. A hit right after a hole is a drop: put your peak there.
- **level of each second** shows where it builds and where it rests.
- **tempo** is a bad sign only when it fits none of these: what you asked, its half or double, its two
  thirds or three halves. A good take of 96 can read 64. Ask again only then. The line
  cannot tell a waltz from a march. If the picture walks in two or four, say "NOT a waltz, never in
  three" in the prompt and ask the user to count along.

## Move the film to the hits

Do this before the animatic is approved: after that the lengths are locked, so only the song can move
(ways 2 and 3). With a voice the words lead: use 2 and 3. In this order:

1. **Move a scene's end.** The drop is at 16.90 s and the scene before the peak ends at 16.2: make its
   `dur` 0.7 longer. A cue inside a scene is in scene seconds: hit time minus the scene's start.
2. **Cut the song** so that a hit falls where the story needs it. Song hit at 18.4, film peak at 16.9:
   start the song 1.5 s in. Add the new file under a new id.

```sh
ffmpeg -nostdin -i song-a.wav -af "atrim=start=1.5:duration=30,asetpts=PTS-STARTPTS,afade=t=out:st=29.8:d=0.2" song-a-cut.wav
```

3. **Start the song later**, here by 1.2 s:

```sh
ffmpeg -nostdin -i song-a.wav -af "adelay=1200:all=1" song-a-late.wav
```

Cut with `atrim`, as above. `-ss` after `-i` together with `afade` can leave an almost silent file.
Then run `cues build`, `render all`, `mix` and `assemble`, and measure the video again.
