export const BRIEF: readonly string[] = [
  "Show one moment of the film in 2 or 3 looks, so that the user picks one from pictures. Never pick for them.",
  "Take the one moment that carries the film and is hard to draw. The looks differ in more than colour.",
  "Each look is looks/<look>/, a whole copy of that scene's folder. Paint only its look/; the rest stays as approved.",
  'styleframes/plan.json: a row for each look, {"id": <look>, "look": <look>, "beat", "t", "why"}, one beat and one t.',
  "Design each format on its own, never cropped from another. Show the real subject; invent no number or quote.",
  "Render with framevise render styleframes; repeat it while pending, fix what fails.",
  "The whole film must draw in under 20 minutes. One picture's time says nothing of that; the motion test tells it.",
  "Look at every still and its text against the bar; fix what fails, don't just report it.",
  "Any edit after a render makes the stills stale: render all again before submit.",
  "Offer every look: framevise submit styleframes --option <look>=<one line: what it is>.",
  "If the moment itself is weak, go back: change its scene, then framevise submit script opens the animatic again.",
  "Only if expects does not list looks/ (an older film): paint each scene's look/ from stylesheet.md; plan 3 to 5 moments.",
];
