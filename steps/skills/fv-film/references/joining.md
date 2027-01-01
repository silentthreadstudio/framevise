# Joining pieces

**The joins stand in `film/parts.md` before anybody starts.** For each: the second, what is on screen, and for everything that is seen on both sides: place, size, turn, colour, speed and direction. Where the two sides differ, decide which one is right, and change the other **before** its last part. Never hide a difference in one picture.

**Carry the movement over.** If something moves into the join with speed, it leaves with that speed. The next move may already start while the last one settles. A rest belongs where the plan has one, not where two files meet.

**Best is no join:** one scene, one clock, all pieces as functions of the time. Each piece is a file of its own, and the page loads a piece's pictures only when it draws one of its seconds, or every look at one piece waits for all of them. So `window.draw` waits for them, not `window.ready`: `window.draw = async (t) => { const part = partAt(t); await part.load(); part.draw(t); }`, where `load` keeps its promise. A picture that is still on its way when a second is painted stops the film. If two pieces must stay separate renders, let them overlap by a second, compare the overlap picture by picture, and change over in the picture where they are the same.

**A stretch nobody has built yet** is not a join. Build it, look at it alone, and say in the label that the user sees it for the first time.

**The easy moves:** each has a cause in what came before. Do not invent new things here. If a move between two pieces is hard, it is not an easy move: test it alone.

**A scene is filmed alone before its neighbours are there.** So its first and last picture, place, speed and light are taken from `film/parts.md` and not from the scene beside it. One long camera move over several moments stays one piece of one maker, who films it moment by moment, each with its own seconds.

**Sound** runs over the joins. Put it on the film's clock, not in pieces: once on the seconds of `film/parts.md`, and once more when the parts are joined. Set each hit from the picture where things touch. Sounds that were approved without a song need room when the song arrives: turn the song down, or thin it out while they play, before making them louder.

**Look at** one picture before, the join, and one after, at full size. Then a strip of one second around it, every second or third picture.
