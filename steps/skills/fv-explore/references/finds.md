# A find

One thing on the table, in one file: `finds/<name>.json`. The name is short and stays, because others name it in `from`.

```json
{ "kind": "inspiration", "title": "A light that crosses a room", "line": "The light tells the time, and nobody has to say it.",
  "file": "research/light.mp4", "more": ["research/light-1.png", "research/light-2.png"],
  "by": "Who made it", "source": "https://the-page-it-is-on", "licence": "Only to look at", "who": "fv-scout" }
```

- **`kind`:** `film` (films like ours), `inspiration`, `test` (our own), `picture`, `song`, `voice`, `font` or `fact`.
- **`title`:** what one sees or hears, in the user's language, in a few words. Of a fact its number, "8 times", and `line` says what it counts.
- **`line`:** one short sentence, what it is good for here. It is read in two seconds, under a picture.
- **`file`:** what there is to look at or to hear: a short clip, a picture, a sound, a font. `more` holds its best moments, or the other films of a group. Save both small, in `research/`.
- **`licence`:** whether we may use it, in words anybody understands: "Yes, if we name them", "Only to look at".
- **`from`:** the find because of which this one was made or looked for. Only then.
- **`use`:** of a song the seconds the film would use: `[166, 206]`.
- **`failed`:** why its source did not open. Then without `file`.

A film that cannot be saved: a picture of it in `file`, and its page in `source`.
