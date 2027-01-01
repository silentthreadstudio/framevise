---
name: fv-intent
description: "Turns a video idea into a short intent the user can correct. Use at the start of a new video, before any research or design."
metadata:
  version: 1.0.0
---

# Intent

## What it is

The intent says what the video is, who tells it, for whom, and what they understand at the end. It is not the idea yet, and not the look. It is two sentences and a few quick pictures that the user can judge at a glance and correct with a press, and everything after it is held against it.

It ends when the user says yes. Then others work from the file you save, without having read the chat.

## First: is there an idea, or the beginning of one?

Can you say with their words **who tells this** and **what people understand at the end**? Then go on below, and be quick. If you had to invent one of the two, the idea is still raw, however much they wrote. Then you help them find it before anything else: up to three readings of the same idea, each with one quick picture. The same when they ask for help with a simple idea. See [give it form](references/give-it-form.md).

## The five moves

1. **Keep their words.** What they said is fixed: never ask it again, never improve it in silence. If they described how something looks or works, that is the video they see in their head. If you want to move away from it, say so in one line and let them choose.
2. **Name the kind:** explain, sell, tell a story, show craft, continue a series. It decides what is missing. "A fake ad for my portfolio" looks like selling, but it shows craft. See [kinds](references/kinds.md).
3. **Fill the gaps yourself:** for whom, the feeling, what must be clear in the first seconds, length, shape, sound. Not who tells it and what people understand: a wrong guess there costs a whole film. Each guess with its reason, and marked as a guess.
4. **Test every question.** You may ask only if all three are true:
   - only the user can know it;
   - another answer makes another video;
   - you cannot find it out, and a wrong guess would be costly to undo.

   Usually none is left. **One is the most.** The rest become guesses they can correct.
5. **Show it back,** and begin with what you want to find out next.

## Do not fill the hole with a picture

It is tempting to answer with a finished film: the message in a tunnel, the beans in slow motion. The first picture that comes to you came to everybody, and once it is written down, the whole video follows it. So:

- The quick pictures are no exception: they show who and what is in the frame, in grey, never a look.
- If the user brought a picture, an idea or an ending, it goes in, in their words.
- A guess about the tone or the sound is fine. A clever idea for the whole film is not: if they brought none, it is still open, and comes in `fv-explore`, from what was found.
- If they are far ahead already (length, colours, order, last picture), do not hold them up. One sentence that shows you understood, and as rows the few things you still had to guess. Do not list back what they told you.

## What you send

Almost no words. The app shows the film at the left in two sentences, and at the right what it could look like. All of it is on the sheet, `show/intent.json`:

```json
{ "title": "Why the wifi is bad in my kitchen", "format": "16x9",
  "say": "We follow the signal from the router through a home, and see how little is left in the kitchen.",
  "pictures": [{ "title": "Beginning", "file": "tried/beginning.png" }],
  "rows": [
    { "name": "Length", "value": "60 seconds" }, { "name": "Shape", "value": "Wide" },
    { "name": "How big", "value": "Small, because one drawing explains it", "size": "small", "others": [{ "value": "Showpiece, every room another world", "size": "showpiece" }] },
    { "name": "Voice", "value": "Calm", "file": "tried/calm.wav", "others": [{ "value": "Dry", "file": "tried/dry.wav" }] }],
  "ask": "How should it end?",
  "answers": [{ "id": "bar", "title": "The phone has one bar left", "suggested": true }, { "id": "fix", "title": "We show how to fix it" }] }
```

- **`say`:** one or two sentences, in their language. What they said and what you guessed must never look the same, so a guess that matters is a row or the question.
- **`pictures`:** three quick grey sketches at most, such as beginning, middle and end, made by the Art Director in minutes and saved in `tried/`. The user sees each one as soon as it is saved, under the name of its file.
- **`rows`:** only what matters to this film and could be otherwise, six at most. The app offers other lengths and shapes by itself; for the rest write one to three `others`. In another language give the row its `kind`: `length`, `shape`, `voice`, `sound` or `language`.
- **How big the film should be is always a row.** You propose it, with one plain reason about this film, all in the value and at most 60 letters: "Small, because one joke carries it"; `others` holds the other size, and each has its `size`. **Small** is one idea told well, in one or two places. **A showpiece** is for a film that people should talk about: it brings something new to see all the way through, and it takes about half as long again. A small film is not a worse one: do not propose a showpiece for a quick joke, nor a small one because it is easier. Without an answer it is small.
- **A brought intent has no row,** so you say the size with it: `framevise yes intent '<their words>' --brought --size showpiece`. It is what they wrote. If they wrote nothing about it, take `small` and tell them in one line that it can be a showpiece.
- **`ask` and `answers`:** one question, only if the answer changes the film. The one you would take has `"suggested": true`, so that a yes is enough. Otherwise leave both out. "Shall I go?" does not count.
- **A raw idea:** two or three `answers` instead, one of them always the literal one, each with a `line` and its picture in `file`. No `pictures`, and no `rows` but one: if they wrote how big they want it, `How big` stands there as they said. Else it comes with the round after, and the yes to an idea does not decide it. `say` is one sentence: which one you would take, and why; that one may have `"suggested": true`, and nothing is picked for them.

If `framevise next` says that the voices are not on this computer, no row offers a voice to hear: open `fv-tools` first.

Never wait for a picture or a sound. Name its file and show the sheet: what the sheet names may be made, and made again after a mistake, until the user answers, and nothing else. Each one comes into its place by itself. Do not show the sheet again for it.

When they answer, `wait` prints the rows they changed, with the old and the new value. Those are their words now. If they want another round, show the new values and draw the pictures again for them.

A real shop, product or person whose facts are missing: say in one line in the chat what you need and what happens without it. If you need a yes for money or for a test on their computer, that is the place too.

## What you save

`intent.md` in the video's folder, after the yes:

- the kind, and the video in one sentence;
- **said** (their words) and **guessed** (yours), apart;
- who tells it, for whom, and the sentence they take home;
- the feeling, clear in the first seconds;
- length, shape, sound, small or showpiece, where it will be seen;
- **not this:** what they refused or do not want;
- open: what the next step must find.

Two whole ones are in `examples/`.

## How it goes wrong

| What happens | Why it hurts |
|---|---|
| Rows for everything that can be set | It is a form again. A row that nobody would change is left out. |
| "Who is it for? Where will it play? How long?" | It feels like a form. They came for somebody who thinks along. |
| You guessed who tells it and why, and went on | Every scene can be good and the film is still another one. They find out when it is finished. |
| A question about something they said | They feel nobody listened. |
| You quietly made another film out of theirs | It may be good, and it is still not what they asked for. They notice at the end. |
| Guesses written like facts | They cannot see what to correct. |
| A real shop, product or person with invented facts | Never. Leave the place open and name what is missing. |
| Somebody else's brand, character or game used as it is | It is not theirs to publish. Take what they love about it, build your own, and say so. |
| A made-up product treated as a real one | No market research, no buyers. Invent it, name it, enjoy it. |

When they answer, read what the words mean before you go on: [answers](references/answers.md).
