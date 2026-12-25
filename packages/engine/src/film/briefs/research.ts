import { Measurement } from "@framevise/spec";

const fields = Object.keys(Measurement.shape).join(", ");

export const BRIEF: readonly string[] = [
  "Start from idea.md, the user's own words. Keep their subject.",
  "Given a picture, link or film as a reference: note it in research/references.md, as fv-research says.",
  "Find how the subject really works, and what real data, run or recording could drive the picture.",
  "Find what is proven to work for this audience, not only facts about the subject.",
  "Never invent or estimate a number, fact or quote. Unknown is an answer (D57).",
  "A number from the web needs the url, title and date you retrieved it. Open the page itself.",
  "When the subject can be run or measured on this machine, measure it instead of trusting a claim.",
  `Each measurement: research/measurements/<id>/measurement.json with ${fields}.`,
  "script and output are two files in that folder; date is YYYY-MM-DD. Never edit the output.",
  'Set "title" in film.json: the film\'s name, a few words from idea.md. Keep one the owner gave.',
  "When submit names no gate, go on to the ideas, and tell what you found with them, in the chat.",
  "If the evidence goes against the user's idea, say so there, plainly, before any story.",
];
