---
name: fv-explore
description: "Chooses which research jobs a video needs, sends them and joins the results. Use after the intent, when facts, material or ideas are missing."
metadata:
  version: 1.0.0
---

# Explore

## What it is

Explore finds what the video will be made of: what is true, what already exists, what it could look like, and whether it can be made. The user watches it come in, on a table in the app, and says what they like. It ends with two or three directions that grew from that, and the user picks one, mixes them, or refuses all.

It is where a video stops looking like all the others. An agent that starts to draw from what it already knows draws what everybody draws.

You conduct it. You choose the jobs, brief them, stop them and join what they bring. You do not do all of them yourself, and a small video may need only one.

## Before you send anybody

1. Read `intent.md`. Write down what the video needs and you do not have. Not what would be nice to know.
2. **Ask where this video can fail.** Usually it is one or two places: the thing nobody can see, the material that looks fake, the joke that must land. Send your best effort there. If the user named such a place, that is the first one.
3. Look at what the kind of video does not need. Craft and invented products need no buyers and no market. A story needs no statistics. A lesson needs no mood pictures.

## The jobs

| Job | When | Enough when |
|---|---|---|
| **Material** the user has | a brand, a product, code, a series, recordings | we know what is real, what must not change, what may be shown |
| **Facts** | the video explains or claims something | each claim has a source, two when much hangs on it |
| **A real test** | we could measure it instead of quoting it. Ask first | it was repeated and tells the same story |
| **Real pictures** | people, places or events that exist | each moment that needs one has one we may use |
| **Songs, voices, fonts** | nearly every video, but after a direction is chosen, unless the song or the letters are the idea | the user chose, on the same moment or line |
| **Inspiration** | there is no look yet | one true sentence says why ours is different |
| **Technique** | nobody knows if it can be made, or how long it takes | the smallest thing that runs answers it |

Send them at the same time when they do not need each other. Two or three at once is plenty on one computer, and only one that renders. What each job must bring, and its usual mistakes: [jobs](references/jobs.md). How to brief one: [the brief](references/brief.md).

## The table

The app shows a table that fills while your team works. Everything found lies there as soon as it is saved: nobody waits for a report, and you run no `show` for it.

- **First of all write one line into `explore.md`: what you look for.** `# <what has to be found for this very video, in a few words>`. The user reads it beside the table all the time.
- **Under it, one small heading for each question** you send somebody out with, at most 60 letters, and below it what you know so far, in one line: `## Which new name?`, then `Three look free. Two are taken.` At most 240 letters. Keep that line true while finds come in.
- **Ask the user only what the team cannot find out,** such as a wish, a fact about their own life or what they may show. Put `For the user: <why you ask, in one line>` under that question: the app then shows it as a question to them. Every other question stays the team's, and never waits for them.
- **Every find says which question it answers:** `"question": "Which new name?"`, in the same words. Put the question into each brief. The app lays the finds out by it.
- **One find is one small file,** `finds/<name>.json`, written by whoever found it, at once and one by one. What is in it: [a find](references/finds.md). Tell every helper to save this way.
- **Bring what can be seen or heard.** The user judges by looking and reads little: a find is a picture, a clip or a sound with a few words. A link alone is enough for a film: the app shows the picture of its page.
- **The second line of every brief says what it brings:** `Brings: song`, or `Brings: test from <find>` when it is because of something on the table. The app then shows who works on what, and where it will lie.
- **A like or a no reaches you by itself.** A like is a wish for more: send somebody at once to try it on the user's own subject, or to look for one more like it. What comes of it has `"from": "<find>"`, and the app draws the line. After a no, look elsewhere. It is not a yes to the step.
- **Our own quick tests lie there too,** beside what inspired them. They are often what the user picks from.
- When a source does not open, save the find with `failed` and the reason. The user says whether to try again.

## While they work

- **Read what comes in at once.** One finding can make another job useless, or turn it.
- **Look at a finding against you twice.** If all of them prove what you thought at the start, the brief was leading, or nobody looked.
- **Stop in time.** When the last thing you learned changed nothing in the video, it is enough. At two thirds of the time you MUST write the directions from what lies on the table. What comes in later still lands there.
- **Watching is slow, a small test is quick.** Films take an agent many times longer than ten lines of code. Say how many to watch.
- If the user writes something new, change `intent.md` first, then tell only the jobs it touches, or stop them.
- Tell the user what surprised you, in one line. Do not send them reports.

## Join: two or three directions

A direction is not a style. It says what the video **is**, so that somebody who reads it sees their own film. How to write one, and how to see that two are the same: [directions](references/directions.md).

On the sheet each one is an answer: the film in a `title` of one sentence, a short `line`, **one quick grey sketch** of what one mostly sees in `file`, and in `from` the finds it grew from. The Art Director draws the sketches in minutes, all in the same grey, so that none looks better than the others. No designed picture: the first one becomes the film, and the other directions are dead. The one you would take has `"suggested": true`. The user picks it themselves.

**For a showpiece you MUST bring at least one direction that could not be made with one place and one view:** what happens in it needs the picture itself to become something else on the way. If all of them would work as one long shot, look again. Where the film goes is a part of the idea and has a cause in it, not a tour of effects.

**If a direction brings a name for the film,** it stands alone in `name`, such as `"name": "Night Oven"`, and not in the title. The film is called so once the user takes it.

**A doubt belongs to its direction:** `weak` in that answer, one short line, at most 60 letters. The app shows it under its words. `say` is one or two sentences, and no list of what is wrong with each.

```json
{ "say": "Each one grew from what you like.",
  "answers": [
    { "id": "moon", "title": "The oven window is a moon, and it rises while we wait", "line": "Thirty hours behind one round glass.", "file": "tried/moon.png", "from": ["light", "light-on-dough"], "weak": "Nothing moves for the first three seconds.", "suggested": true },
    { "id": "street", "title": "A street sleeps, and one window stays lit", "file": "tried/street.png", "from": ["windows"] }] }
```

The long version stays in `explore.md`.

**What you tried for real is shown, never only told:** a clip that proves something can be made, a recording, a measured picture, each as a find of the kind `test`. Its `line` says what to judge and what to ignore: "Only how the water moves. The colours mean nothing."

## What you save

`explore.md` in the video's folder: what you look for; what was found that counts; the directions; the choice, in the user's words; and **what we must not do,** because everybody does it. At most two pages. Files with a licence go into `material/` with the licence next to them, small tests into `tried/`, each with its find: the next step builds on those that worked. Try movement with `framevise clip`, not with hundreds of single pictures.

## How it goes wrong

| What happens | What it does to the video |
|---|---|
| All the jobs, just to be safe | hours, and a pile nobody reads |
| Looking only inside the subject | it looks like the others, only later |
| "I know this product or game" | from memory it is the average of everything. Look at the real one |
| Three directions, one film in three colours | the user has nothing to choose |
| The research is about the market, the video is about craft | nobody needed it |
| Reading about a video instead of watching it | the reason it works is in the seconds |
