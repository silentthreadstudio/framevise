export const BRIEF: readonly string[] = [
  "Show one moment of the film in 2 or 3 looks, so that the owner picks one from pictures. Never pick it for him.",
  "Take the one moment that carries the film and is hard to draw. The looks differ in more than colour.",
  "Each look is looks/<look>/, a whole copy of that scene's folder. Paint only its look/; the rest stays as approved.",
  'styleframes/plan.json: a row for each look, {"id": <look>, "look": <look>, "beat", "t", "why"}, one beat and one t.',
  "Design each format on its own, never cropped from another. Show the real subject; invent no number or quote.",
  "Render with framevise render styleframes, timed; repeat it while pending, fix what fails.",
  "The whole film must draw in under 20 minutes. One picture's time is a first hint: tell it beside each look.",
  "Look at every still and its text against the bar; fix what fails, don't just report it.",
  "Any edit after a render makes the stills stale: render all again before submit.",
  "Offer every look: framevise submit styleframes --option <look>=<one line: what it is, and its time>.",
  "If the moment itself is weak, go back: change its scene, then framevise submit script opens the animatic again.",
  "No looks/ in expects: an older film. Paint each scene's look/ from stylesheet.md, and plan 3 to 5 moments.",
];
