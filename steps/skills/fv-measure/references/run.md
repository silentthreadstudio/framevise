# What to run

Look at the manual of the tool on this computer; options differ between systems.

**A page or a server**
```sh
curl -s -o /dev/null -w 'name %{time_namelookup} connect %{time_connect} secure %{time_appconnect} first byte %{time_starttransfer} all %{time_total}\n' https://example.org/
ping -c 10 example.org           # there and back
traceroute example.org           # the way; many stations do not answer, and their places on a map are guesses
dig +stats example.org           # who answers the name, and how fast
```
Times of `curl` are counted from the start, not from the step before: subtract. Names are remembered: the second question is quicker than the first, and that is itself a nice film. "Near" and "far" need the same file on both.

**With and without something** (VPN, cache, a new version): with, without, with, without. Note which one was on.

**A program:** `fair.py`, or its own clock. First run and later runs are two different answers.

**An AI model on this computer:** same words, same settings, a fixed seed. Time to the first word and words per second are two numbers. Close other programs; look at the memory. Many tries, because the answers differ. If you show what it said, show it unchanged.

**A picture or video:** size of the file, seconds to make it, and the picture itself side by side. Two settings at the same file size is fairer than at the same setting.

**People's senses:** do not measure them with three friends and call it a study. "Three friends tried it" is fine if you say so.
