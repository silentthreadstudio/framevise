# A play that can be filmed

1. **Build the small real thing.** One page. State in one object, changed only by `step()`, 120 steps a second, never by the clock. Things have a place, a speed, a weight, and a home they can return to. Input is only: where the pointer is, is it down, which key.
2. **Write the person,** not the animation. A list of wishes with small faults: *takes the clock, it slips, takes it again, holds it over the headline, no, puts it beside the ticket.* It moves the pointer with the rules of a human hand and presses keys. It never changes the state itself.
3. **Record:** pointer places with their step, and every change that happened. `{ steps, pointer: [[step, x, y, down]], keys: [[step, "n"]], changes: [{ step, what, how }] }`
4. **Play it back** in a second page with other cameras. The same record must end in the same state: compare a hash. If it differs, there is a clock or a chance in it.
5. **Cut the film out of the record.** `film second -> play second`: leave out dull parts, slow one down. Cameras hang on what happened (`changes`), and a little later than it.
6. **Sound comes from `changes`,** so each click is where it belongs.

If the user can play himself, his minute is better than any written person. If he cannot, this is the honest second best, and say so.

**Because it remembers, it cannot start in the middle.** A picture at 20 s needs all steps before it. That is quick without drawing, but render such a film in one go.

**Test:** show stills to somebody who knows nothing. Ask: does a person or a script move this? What gives it away? Then repair the loudest thing. It will not become perfect; people who watch it moving are kinder than the test.
