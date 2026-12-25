---
name: fv-directing
description: Runs a framevise film one step at a time with its user - the story in the chat, then storyboard, animatic, style frames, motion test and film. It asks the engine for the next step, does it with the named skill or agent, submits it, opens the user's gate and waits. Holds how to write to the user, the label of each video, and which step to go back to when one fails. Use when the user wants to make, continue or resume a film, asks what comes next, or mentions a gate, a refusal or notes. Not for changing framevise itself or for media work outside a film.
license: Apache-2.0
metadata:
  version: 0.4.0
---

# Directing a framevise film

The engine owns the order of the work, the user decides at each gate, you do the rest. In every fv
skill, *must* or no mark at all is a rule; *good* worked in films that people liked; *try* is unproven:
look twice at what comes out.

## The loop

It is in the project's rules: `next`, the named skill, `submit`, the gate. What they do not say:

- An `agent` gets the step id, `refs`, `expects`, `brief` and the user's exact words. It cannot reach the user: it returns,
  you talk and submit. A `skill` of `none`: the `brief` says all.
- Commands, fields, exit codes: [commands](references/commands.md).

## What the user sees, in this order

| Stop | Step | They get | Label |
|---|---|---|---|
| **Idea** | `research`, `concept`; no gate | three tiny stories in the chat, then the one they take, second by second, until they say yes | none, it is text |
| **Storyboard** | `concept` | that story in 4 to 8 simple still pictures, one a second, silent | SKETCH |
| **Animatic** | `script` | the whole film in the same flat shapes, moving, with basic sound | SKETCH |
| **Style frames** | `styleframes` | one moment in 2 or 3 looks, as pictures side by side | TEST |
| **Motion test** | `beat` | 3 to 10 s of the hardest part, finished, and how long the whole film will take to draw | TEST |
| **Film** | `film` | the film, after its polish rounds. Never the first try | FINISHED FILM |

`research`, `look`, `build`, `assemble` and `critique` have no stop: one line of news, and on. (Older
films stop at `research` and `look` too: `submit` says so.)

## When a step fails, go back one step

A small note is mended where it is (`fv-eye`). But when they do not want it, or a second repair
does not help, do not polish: the cause lies one step earlier. Say which step and why in two lines,
ask, go. How, command by command: [going back](references/commands.md#going-back-a-step).

| Refused | Go back to |
|---|---|
| storyboard | the idea: another story, in the chat. Only a picture is unclear? Redraw it |
| animatic | the storyboard |
| style frames | two or three new looks; the animatic if the moment itself is weak |
| motion test | the style frames |
| film | argument: storyboard · joins, shapes: animatic · look, reading: style frames · polish of movement: motion test |

## Working with the user

- **First say what you will make:** what, how it looks, how long, which shape, what you assumed. Two
  lines, in the same message as the ideas.
- **After each yes, before you work: one line,** what you make now and what they see next. "Drawing it now:
  you get eight simple pictures."
- **A first picture about 5 minutes after the yes to the story:** the storyboard, or its first and last picture.
- **News while you work,** one line: what is done, what runs now. You cannot write while an agent works. So give out
  work in parts of about 5 minutes, or do it yourself, and write between the parts. Never promise a time that you
  cannot keep.
- **One thing at a time:** one film, one step, one question. Never a list of things to
  judge, never a small exercise in place of their film.
- **At most 60 words in a message,** the stories apart: it is read on a phone. Their language, no step names of the
  engine, no file path unless they ask, no praise of your own work.
- **"Good" is not a yes, silence neither.** What to offer then: `fv-idea`, "Hear the answer".
- **Never choose a look for them.** Show pictures of the same moment. Asked for your pick, give it with one
  reason; they still press.
- **A note changes only its own seconds.** Keep their words exactly as written.
- **"Stop" stops everything:** `{{profile.cli.name}} job cancel <id>` for each running job, the agents, the
  waiting. Answer "Stopped. Nothing runs. Say go when you want to go on." Then do nothing, not even a
  small thing, until they say go.
- **Say what nobody checked.** You see frames; you cannot hear, or watch at speed.

## The message at a gate

Attach the file itself, [small enough for a phone](references/commands.md#a-copy-for-the-phone). A yes in the chat is not
the approval: the link is, and it opens only on the computer that makes the film. So it stands last.

```
<SKETCH | TEST | FINISHED FILM>, <seconds>, <with sound | silent>. It tests <one thing>.
Look at: <what to watch, with its second; never what it means>
Ignore: <what is not done yet>

<one question>

Opens on your Mac: <url>
```

*An animatic:*

> **SKETCH**, 8 s, with rough sound. It tests how the film moves.
> Look at: the mitten, from 3 to 5 s.
> Ignore: colour and light. They come next.
> I measured the sound, but nobody has heard it yet.
>
> Do you want to see this one finished?
>
> Opens on your Mac: http://…

The one question: at the storyboard "What happens in it, in your words?" · at the style frames "Which one is your film:
A, B or C?", each with three words for what it is made of · at the motion test "Shall the whole film look like this?" ·
at the film "Is this your finished film?"
