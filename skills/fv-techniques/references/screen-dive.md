# Screen dive

Job: join two beats
The viewer: goes into what is on the screen we were watching.
Use when: the first picture holds a screen and the next beat is what that screen shows.
Not when: no screen is in the picture; the screen is too small to notice.
Write first: "On the <device>, <next picture> appears, and we go in."

Rules
- Change the screen's content to the next picture first, as a real display would.
- Give the viewer a moment to see it there: start near 0.5 s.
- Then move all four corners of the screen to the corners of the frame, eased: start near 1 s.
- Keep the screen's perspective right all the way. It ends square and full.
- The landed picture is sharp at full size, not an enlarged small one.
- The camera drifts slightly before the dive, so the move has somewhere to start.

Build it: measure the screen's four corners; map the next picture into them and interpolate the
corners from time. A moving screen needs its corners for every frame.
Sound: a click when the screen changes, a falling sweep through the dive, a hit on landing.
Serves: a cockpit display into the storm ahead; a museum kiosk into its archive; a phone map into
the street.

Fails when: the picture slides over the glass at an angle, or lands soft.
Check: mid-dive, the content's edges stay on the screen's edges.
