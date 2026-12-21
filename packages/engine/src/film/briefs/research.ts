import { Measurement } from "@framevise/spec";

const fields = Object.keys(Measurement.shape).join(", ");

export const BRIEF: readonly string[] = [
  "Start from idea.md, the user's own words. Keep their subject.",
  "Find how the subject really works, and what real data, run or recording could drive the picture.",
  "Find what is proven to work for this audience, not only facts about the subject.",
  "Never invent or estimate a number, fact or quote. Unknown is an answer (D57).",
  "A number from the web needs the url, title and date you retrieved it. Open the page itself.",
  "When the subject can be run or measured on this machine, measure it instead of trusting a claim.",
  `Each measurement: research/measurements/<id>/measurement.json with ${fields}.`,
  "script and output are file names in that folder. Save the output as printed; never edit it.",
  "If the evidence contradicts the idea, say so plainly.",
];
