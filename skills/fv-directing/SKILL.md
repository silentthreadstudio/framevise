---
name: fv-directing
description: Runs a framevise film one step at a time. It asks the engine for the next step, does the step with the named skill or agent, submits it, opens the owner's gate and polls until the owner decides. Use when the user wants to make, continue or resume a film, asks what the next step is, or mentions a gate, a submit, a refusal or the owner's notes. Not for changing framevise itself or for one-off media work outside a film.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Directing a framevise film

The engine owns the order of the work. You ask it for the next step, do that step, and hand the
result back. The owner decides at each gate. These rules hold for the whole session:

- Only the main session opens gates, polls `gate wait` and talks to the owner.
- Call `{{profile.cli.name}}` with `--json` and read the JSON, not the prose.
- Never decide a gate, close a note or edit the journal yourself.

## The loop

1. **Ask.** Run `{{profile.cli.name}} next --json`. The step names its `stage`, the `skill` to load,
   the `agent` to delegate to, the `refs` to read, the `inputs`, and the files it `expects`. Its
   `brief`, when there is one, is the stage's own rules.
2. **Load.** Load the named `fv-…` skill. It holds the craft for that stage. A `skill` of `none` has
   no skill: the `brief` says all.
3. **Do.** An `agent` of `none` means the step is yours. Otherwise do it yourself, or delegate it to
   the named agent with the step id, `refs`, `expects` and `brief`. Write only what `expects` lists
   or `brief` names; the notes of the working loop go in `turns/`, and pictures for a stranger
   outside the film folder. To render, run `{{profile.cli.name}} render` and run the same command
   again while its `status` is `pending`.
4. **Submit.** Run `{{profile.cli.name}} submit <step> --json`. On misses, fix each one and submit
   again. Do what its `notes` ask and tell the owner what is left.
5. **Gate.** When the submit names a gate, run `{{profile.cli.name}} gate open <stage> --json` and
   give the owner the `url`. Then run `{{profile.cli.name}} gate wait <gate_id> --json` again while
   `status` is `pending`. Each wait returns within 45 seconds, inside both hosts' shell timeouts.
6. **Read.** When `status` is `decided`, read the `decision` and every note, then ask for the next
   step. Notes come back as fix steps.

## When the engine refuses

Exit code 3 means the call was out of order. The JSON says what the engine expected and gives a
`hint`, such as the `gate wait` to run. Do what the hint says. A refusal is never worked around.

The exit codes and the JSON each command returns are in
[references/commands.md](references/commands.md). Read it when a reply is not one you expected.

## Delegating a step

A subagent cannot reach the owner, so it does the work and returns. Give it the step id, the `refs`,
the `expects`, the `brief` and the owner's words about that step: for research, the notes in
`decisions/research.json`, when there are any. When it returns, check its files against `expects`
(`research/references.md` is there only with a reference), then submit from the main session.

## Talking to the owner

Say what ran, what was submitted and which gate is open, with its url. Ask nothing that a gate
already asks. While a gate is pending, keep polling: the owner decides in the room or in the
terminal.

CONFIRMED means that the person whose films taught us this has said it.

**The order is idea, story, sketch, a few finished seconds, film.** CONFIRMED. The story is told in
the chat, beat by beat, and improved until they say yes, before anything is drawn (`fv-plot`). This
is the one talk that no gate asks for; the approval is still given at the gate.

**Every video you show has a label, above its link.** CONFIRMED. Without one, a person judges the
colours of a sketch or takes a test for the film.

```
SKETCH | TEST | FINISHED FILM · <seconds> · <with sound | silent>
It tests: <one thing>
Look at: <what to watch, with its second; never what the story means>
Ignore: <what is not done yet, such as colour, joins, the voice>
```

| Step | Label |
|---|---|
| concept, script | SKETCH: a few seconds; then the whole film in grey |
| styleframes, beat | TEST of the look: stills; then a few finished seconds |
| film | FINISHED FILM: ignore nothing |

**Try things on the real film.** CONFIRMED. If you doubt a look, a join or a sound, test it on this
film's own seconds, not in a small exercise beside it. Never send a menu of unrelated things to
judge at once: one film, one question.
