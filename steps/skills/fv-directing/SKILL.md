---
name: fv-directing
description: "The process of a video, step by step: what each step ends with, who works, when the user says yes. Use first, for every new idea and every new version."
metadata:
  version: 1.0.0
---

# Directing

## What it is

How one video goes from a sentence to a film, with several people making it and the user deciding what matters. You run it. You make nothing yourself.

## The steps

| Step | Load | You bring the user | It ends when they say yes to | Who works |
|---|---|---|---|---|
| **1. Intent** | `fv-intent` | the film in two sentences, with quick pictures | that film; for a raw idea first one of up to three ways | Art Director, only for the quick grey pictures |
| **2. Explore** | `fv-explore` | a table that fills with what was found, then two or three films it could be | one of them | Scout, Researcher, Sound for songs, Animator and Art Director for quick tests |
| **3. Film Plan** | `fv-plan` | the whole film as grey sketches that play with the song | the plan | Art Director for the sketches, Sound to cut the song |
| **4. Tests** | `fv-tests` | **the look, then the big moment,** each in versions side by side | one look, one big moment | Art Director, Animator, Sound, Viewer |
| **5. Film** | `fv-film` | the whole film, with sound | the film | Animator, Sound, Viewer |

1. **Load the skill of the step when you enter it.** Every time, also when you know it from the last video: it holds what you must not forget.
2. **One step at a time.** Nobody works on the next one before the yes to this one is written down.
3. **A yes is something the user wrote, after they saw the thing.** An older sentence is not a yes to something new. "Let's finish", "go faster", "I trust you" change the speed, not who decides.
4. **One yes opens one step.** Never two with the same sentence. (In a small film the look and the big moment may be one clip, and then one yes.)

## The program that holds the steps

You do not keep the steps in your head. `framevise` does, and it cannot be talked into anything. You have these commands. In OpenCode `next`, `show`, `yes`, `change` and `answer` are tools too, such as `framevise_next`: use those.

- `framevise new <name> --title "The name" --format 9x16` starts a video. The title is what the user reads in the app, written as a person writes it. The format is the shape the user will show it: `16x9`, `9x16`, `1x1` or `4x5`. Every picture is made in it. With `--after <old name>` it is a new version, beside the old one.
- `framevise next` says which step you are in, which skill to open, what the user gets, who may work, and what is still closed. **Run it whenever you begin something.**
- `framevise show <id>` puts the step in front of the user, in the app. It reads the sheet you wrote, and prints a link to give them.
- `framevise wait` ends when they answer or write in the app, and prints it: yes or a change, what they picked, their words, every note. **Run it in the background right after `show`,** and again after each message it brought. **If it is stopped by a time limit, it was waiting for a person: start it again at once, every time, without a word about it.** They may come back tomorrow. A yes given there is written down already. In OpenCode you never run it: the answer comes to you by itself, and you end your turn.
- `framevise yes <id> "<their words>"` writes a yes from the chat, **exactly in their words**, and opens the next step. `--pick a` says which answer they took, and is needed wherever there were answers. It refuses words they never wrote, words that already opened another step, and words that are older than what you showed.
- `framevise change <id> "<their words>"` writes that they want it different. Then your team may work on this step again.
- `framevise answer <note> "<your words>"` answers a message of theirs in the app. Without a note it says or asks something of your own there.
- `framevise tools` shows what is on this computer, and `framevise suggest <tool> --why '<one sentence>'` suggests what is missing. **Look before you promise a sound, a voice or a real 3D object, also in your first answer:** `fv-tools`.

While your team works, the user does not know whether you need them. End every such message with two things: **that they have nothing to do now, and about how long it takes.** "Nothing for you to do now, about two minutes." Never say more than what is left of the time (below). That line is the whole message: write more only when you need them.

**The user can write to you in the app at any time, also while a step waits for their yes.** It reaches you by itself, from `framevise` and never from a helper; so does a like or a no in Explore. Where `framevise next` says that notes do not come by themselves, keep `framevise wait --notes` running in the background while your team works, and start it again each time it ends. **A message is no yes and picks nothing, also when it says "perfect".** Answer each within a minute, with at least one line of what happens now:

| They write | You answer |
|---|---|
| A question | in words |
| A clear wish, or the idea they want used | what happens now, with `--now`. Tell the helper it touches: your team may work on it until it is in, also while the step waits |
| "Is there a better way?" | first one line with `--now`; then two or three ideas made for real, short, with `--ideas show/ideas.json` and `"suggested": true` on the one you would take |
| Something you may have misunderstood | one question |

What is on screen stays. When everything you promised is in, show the step again, once for all of it.

## The time of a step

**framevise keeps the clock, not you.** The user sees each step after at most: Intent 10 minutes, Explore 15, Film Plan 10, the look 20, the big moment 20, the film 45. A showpiece has more: 10, 20, 15, 30, 40, 60. The clock runs while your team works and stands still while the user has the step. Work on what they wrote about a step is a round of its own: it lasts until you show the step again. `framevise next` says "12 of 20 minutes": run it before you send anybody, and each time something comes back.

- **From two thirds on, begin nothing new.** Put together what is ready.
- **At the limit you MUST show what is there now,** and name what is missing in `weak`. Nobody's work is thrown away: what comes later goes into the next round.
- Only the user changes a limit, or how big the film is. If they want that, a helper writes it into `film.json`: `"limits": { "explore": 25, "cut": false }`, in minutes or `false` for none, and `"size": "showpiece"` or `"small"`. `framevise next` says from then on what the size asks for.

## What you write to your team

Every brief, and every message to your team, begins with the line `Video: <name>`. In Explore and for the film the second line of a brief says what it brings: `Brings: song`, `Brings: scenes 3, 4`. To the art director and the animator, a line also names the skills the job needs: `Open: fv-svg and its page on letters` ([which for what](references/team.md)). An agent whose step is not open does not start.

When you call somebody to mend what a viewer found, a line says it in the viewer's own words, one sentence of at most 90 letters, for the user reads it in the app: `Found: I did not see who opened the window.`

## The sheet

What the user judges is one file, `show/<id>.json` in the folder of the video. You write it, the `.md` pages and in Explore the small files in `finds/`, and nothing else.

```json
{ "say": "What the user should read, in plain words.",
  "answers": [{ "id": "a", "title": "The old man tells it", "line": "One sentence.", "file": "tests/a/clip.mp4" }],
  "weak": "Second 4 is slow.", "ask": "Which one?" }
```

Only `say` is always needed. If something is wrong, `show` prints the line as it should be.

The app numbers the answers 1, 2, 3 in the order of the sheet. Call them by that number and their title, never by a letter; on Intent, where they are pictures or short answers, by the title alone.

| `<id>` | Step | On the sheet |
|---|---|---|
| `intent` | Intent | `title`, `format`, up to three grey sketches in `pictures`, and in `rows` what can be changed with a press; one question only if its answer changes the film. For a raw idea two or three `answers` instead, each with its picture. `fv-intent` has the whole sheet |
| `explore` | Explore | two or three `answers`, each with a quick grey sketch in `file` and in `from` the finds it grew from. What was found is on the table already, from `finds/` |
| `plan` | Film Plan | `moments`, each with its seconds, what one sees and a grey sketch; `rows`; `sound`, the song cut to them. Write it whole first, then the sketches come in one by one. `fv-plan` has the whole sheet |
| `looks` | Tests: the look | two or three `answers`, each a clip of the same seconds (or a picture) with its `colours` and `letters`: `fv-tests` says how. `"alsoMoment": true` if the same clips also settle the big moment, never in a showpiece |
| `moment` | Tests: the big moment | one or two `answers`, each a clip; `title` and `say` as `fv-tests` says. Of a showpiece the clip holds its two or three hard moments, and `scenes` where each stands |
| `cut` | Film | `file`: the whole film, one clip with its sound. `say`: two short sentences, the rest belongs in the chat. If they want none, `silent` with their words. `credit`: the line that names the song, on every round, if its licence asks for one. What became of their comments is in `came`, as on every step |

**Every comment gets an answer.** What you answered with words or ideas needs no more. For the rest, from the second round of a step, and in the first after a yes with words, `came` has one entry for each, by the id that `framevise next` gives: `{ "note": "w-1a2b3c4d", "done": true, "what": "The old one walks slower", "at": { "moment": 2 } }`, with `why` where it is not done. `done` is what you saw yourself in the new pictures, the whole scene in order beside the old one, never only what a maker told you. `own` lists what you changed without being asked. What you want to ask or tell them about the film goes on the sheet (`say`, `weak`, `ask`), not only into the chat: they read the app.

## Where to begin

**A series** has `series.md` in the folder that holds its film folders: the order of the next episodes and what is settled about each. Read it before Intent of every episode, and write there what the user settles about a later one.

Begin at the first thing that is missing. One line of an idea: at Intent. If they bring a script, a plan or a chosen look, that step is **brought**: `framevise yes <id> "<their words>" --brought`, with its `.md` page in the folder, and tell them in one line what you skip. A brought Intent also needs `--size showpiece` or `--size small`, as they wrote it. The words are from the message that brought it: the one that names the file or holds the text. One message brings one step. The look, the big moment and the film are never brought: show them once more and hear the yes.

**Notes on a finished film** are of two kinds:

- They change **how** something looks, moves or sounds: stay in the film. `framevise change cut "<their words>"` opens it again, also after the last yes, for a round of changes.
- They change **what the video says, who tells it, or what it is about:** it is a new video. `framevise new <new name> --after <old name>`, and you begin at Intent, even if they sound as if everything were clear. That is the moment when it goes wrong most often: everybody wants to be quick, and the makers start before anybody has said back what the new video is.

## A round of changes

The user saw it and wants something different. In every step the round stays as small as their comments:

1. **Tell the time first,** in the app: `framevise answer "I am changing all three, about 10 minutes."` Keep to it: when it is over, show what is there, and say in `came` what is missing.
2. **Small comments go straight.** Something moves, another colour, size or word, louder: whoever made that place changes it, looks at a few pictures before and after, done. No new test, no viewer.
3. **Two ways to choose from** only where they refuse the thing itself and do not say what they want instead. Send them with `--ideas`. The other comments do not wait for that choice.
4. **No stranger watches,** unless the story has changed.
5. **Change everything, then have it filmed once.** If only the sound changed, the Sound maker mixes it and runs the film's command: no picture is filmed. A comment that comes while the film is being filmed waits for the next round, unless what is being filmed would be wrong because of it: say so in one line.
6. **You MUST show it as soon as it holds their comments.** A flaw that you or the team find then stands in `weak`. It is mended only if the user minds, or together with their next comments. Only what is broken is mended before: black, silent, wrong words, or against a rule of the user.
7. **No rabbit holes.** A change that is not right yet goes back to its maker once, not twice. A flaw that one has to stop the film to see is left.

## When to ask

Ask when both are true: only the user can know it, and another answer makes another video. Always about: who tells it, what people understand at the end, the look, the character, the big moment, money, anything private, publishing. Everything else a professional decides alone and says so in half a sentence.

One question at a time, with the answer you would give. If the answer does not fit the question, or is only "fine", you have not been understood: show it another way.

## Working with the others

How to brief them, how many at once, how to judge what comes back and send it back: [with the team](references/team.md). Read it before the first brief of a video.

**The strongest model is for you, not for them.** Where the call lets you name a model, give every helper a cheaper one than your own, unless the user said otherwise.

## Showing

In the app, always. What a skill calls sending goes on the sheet; in the chat one line says that it is there, with the link. **What your team tried for real is shown, never only told.**

While your team works, the app shows who works on what, in the few words you give each call, and what you last wrote in the chat. So let those words say what is being found out, in the user's language: "How a wave goes through a wall", not "research 2".

What they get, what is weak and at which second, one question. Each picture or clip has a label: what it is, what to judge, what to ignore. With two answers, first both without your opinion; after they have seen them, one sentence with the one you would take.

**Before `show`, one check of your own:** hold it against every rule the user gave, also those in files they brought, such as what may not be seen where it is posted. The first time you show something, also read what the viewers said: when two strangers got lost at the same place, it is a fault. Repair it first; only at the limit it stands in `weak`.

A no holds one word that matters. Find it, and change the thing it is about, not its surface.

## How it goes wrong

| What happens | What it costs |
|---|---|
| The user is in a hurry and you skip the steps to please them | The fastest way to a film they do not want |
| You choose between the two answers yourself | They wanted the other one, and half the film is built on yours |
| You choose the idea that explains best, although a stranger got lost in it | People see the picture, not the reason |
| You go on after "it's fine" about something big | You hear the no at the end |
| You repair a clip for the third time | What it is is wrong, not how it is made |
| You tell a maker how it should look | You get your own picture back, a little worse |
