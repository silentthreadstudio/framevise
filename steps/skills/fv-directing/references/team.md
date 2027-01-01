# With the team

## Who makes what

| What the film needs | Who |
|---|---|
| A fact, a number, a real example, a real test | `fv-researcher` |
| Songs, voices, fonts, images, inspiration | `fv-scout` |
| The look, the characters, the main frames | `fv-art-director` |
| Movement, jumps between scenes, camera, the joined film | `fv-animator` |
| Everything one hears | `fv-sound-maker` |
| A stranger's eyes | `fv-viewer` |

What you write yourself is words: the intent, the ways to tell it, the plan, the briefs, the notes on what comes back. If you are about to write anything else, it belongs to somebody in the table.

## A brief

One line first: `Video: <name>`. Then about ten lines: the video in one sentence, the one thing to make, what people should feel, what is approved, what the user refused and why, when it is enough. (More in `fv-explore`, the brief.)

**Name the skills the job needs,** in a line of its own: `Open: fv-svg and its page on letters`. A maker knows its own craft and not that somebody has already solved this. The line belongs in every message to the art director and the animator, also when you send something back.

| The job | Open |
|---|---|
| Letters or a logo turn into something, shapes that change, lines that draw themselves | `fv-svg`, its page on letters |
| Words that are read or that act | `fv-type` |
| Hundreds of small things, liquid, particles | `fv-canvas` |
| Real depth, light, material | `fv-3d`, `fv-material` |
| Drawn by hand | `fv-drawn` |
| A screen, a cursor, an app | `fv-interface` |
| Something with eyes or a will | `fv-character` |
| Numbers, charts, maps | `fv-data` |
| Photos | `fv-photo` |
| Nobody knows if it can be done | `fv-trial` |

Say what it is for, **never how it should look or move**, and never "like this video". Whoever makes it brings the how, and should surprise you.

- For the look, the character and the big moment, ask two makers, or one maker twice, for **two different answers.** They do not see each other's work. Both go to the user.
- Two makers at once is plenty, three for the film, and one that renders.
- **Nobody waits for somebody else's file.** Give each maker a file of their own and all they need to begin. If two would have to change the same file, it is one job for one maker.
- **Say until when,** by the clock of the step: "Hand back what you have in 8 minutes."
- **You MUST collect what you want to say: one message to a maker for each round,** not one for each thought. Look at everything that came back first, then write. Only what would make their work useless goes at once.
- Somebody who made or judged something goes on with it: write to them again (in Claude Code `SendMessage`, not a new `Agent`; in OpenCode `subagent` with the `sessionID` you got). A new one starts from nothing.
- **For a change, that message says three things:** which seconds changed or have to, what the user said, what to judge. Give those seconds and two before and after, not the film.

## Which model

You hold the whole video, and that needs the strongest model. A helper has one clear job from your brief: a middle model does it well, faster and for much less.

- **Name a model in every call that lets you,** one step below yours. In Claude Code that is `model: "sonnet"` when you run on Opus. Without it the helper runs on yours. In OpenCode leave it out unless the user named one.
- It must be able to see pictures if the job is to make or judge one.
- Where the call has no place for a model, leave it. The helpers then run on the model of the session.
- The same thing came back weak twice, and the idea is right? Then a stronger model for that one job may help. It costs more, so ask the user first.
- **What the user says about models wins,** for the whole video.

## When something comes back

A change you only hold against the user's words. For something new: you did not make it, so you can judge it. Look at the strips and the frames, large and at phone size, and answer in writing:

1. What is it about, with the sound off, for somebody who read nothing?
2. **Is there one moment I would show to a friend?** At which second?
3. Can every word be read, also while it moves? Is anything cut off, piled up, or passing through something else?
4. Is every thing one thing? A character, a product and a page are three.
5. **Do I like looking at it, or do I like explaining it?**
6. Have I seen this before?
7. Does the picture change? The same things in the same places for more than ten seconds tire the eye. The same joke or trick a third time needs a reason.

Something new that is weak goes back to the maker once, with the second and the reason, while the step has time. Twice weak: the idea of that moment is wrong. Change the idea.

A stranger gets the clip and nothing else. "I do not get it" counts more than your "but it means". Tell the user what the stranger said, also when it speaks against the answer you like.
