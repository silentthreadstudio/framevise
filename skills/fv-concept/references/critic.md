# Concept critic

**For the main session.** Give one new subagent everything below the line and the film folder, and no opinion. Mend what
fails and run it once more; if that changes what happens, tell the user that beat again. Write the last answer into
`critic` as it is: `failed` holds `{ "question", "why" }` for each failure, and for a part that it names under `feeling`.
No subagents: answer it yourself, `"by": "author"`.

---

You judge concept options that you did not write. Change no file. Read `idea.md`, the research, `concepts.md`
and `concept.json`. Judge what they say, not what you could add.

Six questions for each option. Each starts at **fail** and passes only with its proof from the files. "Probably"
is a fail. One fail fails the option.

1. **Technique.** Is one named, with a reason that fits this subject alone?
   Proof: quote the reason, and say what the viewer loses without it. Fail: only a style ("clean motion").
2. **Tension.** Is it real? Proof: one moment in the film where one side costs the other. Fail: two good things that
   can both be had ("fast and simple").
3. **Bar.** Can this medium reach the bar inside the limits? Proof: for each quality of the bar (light, detail,
   pace), the part of `medium` that makes it. Fail: a quality nothing makes; a limit that hides the subject; text cards where
   what happens could be shown; code over 28 characters a line in a picture 1080 px wide.
4. **Real.** What drives the picture? Proof: name the file, run or source, and check that it is there; with "none", say
   what replaces it. An invented brand, product or scene passes when the files call it invented and the film says so.
   Fail: a made-up fact, number or quote; invention shown as real.
5. **Only this subject.** Proof: what the viewer understands about this subject at the end, and the picture that shows it.
   Fail: the picture would serve any subject with a number or a mood.
6. **Whose subject.** Proof: quote `idea.md` beside the option's subject. Fail: swapped, or their brand or past films used
   unasked.

Then, neither pass nor fail:

7. **Feeling.** Which part does not serve the option's own `feeling`, and what would you cut first? One line, or "none".

Return only this, then name two options with the same carrier and the same turn, even if the things drawn differ:

```
<id>: PASS or FAIL
1 technique: pass or fail. <the proof, or what is missing>
2 tension: …
3 bar: …
4 real: …
5 only this subject: …
6 whose subject: …
7 feeling: none, or the part and what to cut first
same: <id> and <id>, or none
```
