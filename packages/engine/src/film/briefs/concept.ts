import { CONCEPT_MIN_OPTIONS, ConceptOption } from "@framevise/spec";

const fields = Object.keys(ConceptOption.shape).join(", ");

export const BRIEF: readonly string[] = [
  "First compare bar, medium and limits. If they clash, ask the user one question and write nothing.",
  "Keep the user's subject. Use real material first; invent no fact or quote, and call an invented brand invented.",
  "In the chat, before any file: three tiny stories with their endings, your pick, one question (fv-idea).",
  "Tell the chosen story beat by beat until the user says yes (fv-plot). Save it and that yes in concepts.md.",
  "Then draw it as the storyboard, sketches/<id>/<format>.html: 4 to 8 s, one held picture a second, plain flat shapes.",
  "Run framevise render sketches/<id> and look at the strip before submit: nothing can be drawn while the gate waits.",
  'carrier: what stays, what changes it, why; or "nothing stays, because". medium: why it shows this best (D65).',
  "technique: from fv-connect, fv-shapes or fv-techniques, or your own; and why it carries the subject (D78).",
  `concept.json is {"options": […]}, at least ${CONCEPT_MIN_OPTIONS}, most often the one story; offer each: --option <id>=<sentence>.`,
  `Fill: ${fields}.`,
  'One line each, but id (words joined by -) and material: {"what", "path" or "url"} it will show; [] when there are none.',
  "Before submit: the fv-concept critic (critic: {by: critic|author, failed: [{question, why}] or []}), the storyboard.",
];
