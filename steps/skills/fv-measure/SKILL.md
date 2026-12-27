---
name: fv-measure
description: "Measures something for real, on this computer or network, instead of quoting it. Use when a video about speed, size, cost or behaviour can show our own numbers."
metadata:
  version: 1.0.0
---

# Measuring

"I tried it, and this happened" is stronger than any quotation, and nobody else has your numbers.

**Ask first.** In four lines: what you will run, what it touches (network, files, accounts, a VPN), how long, whether it costs. Start after the yes. Never against somebody else's server with many requests; ten calm ones are enough.

1. **One question.** "How much longer does the first byte take from the far server?"
2. **What do we expect?** Write it down before. If the result is a surprise, that may be the film; first look for a mistake.
3. **Fair:** same machine, same hour, same size, taking turns (A, B, A, B), nothing else running. Throw away the first round if it warms something up.
4. **At least ten tries.** Say the middle one, and the smallest and largest. Not the most beautiful, and not the average when one was very slow.
5. **Keep everything:** the command, the version, date, place, the raw numbers in a file. Somebody will ask.
6. **What does it not show?** One computer, one city, one evening. That stands on the picture or in the post.

`framevise python scripts/fair.py 12 "A=command one" "B=command two"` takes turns, and prints the middle, smallest and largest time and saves all of them.

Commands for networks, computers and models: [what to run](references/run.md).

**Clean before showing:** own addresses, names of machines, exact places, keys. Show the user what will be seen.

**For the film:** which comparison can be felt? Play both at the same slowness, `fv-data`.
