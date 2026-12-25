import { CONCEPT_MIN_OPTIONS, ConceptOption } from "@framevise/spec";

const fields = Object.keys(ConceptOption.shape).join(", ");

export const BRIEF: readonly string[] = [
  "First compare bar, medium and limits. If they clash, ask the owner one question and write nothing.",
  "Keep the user's subject. Given only references or a technique: fresh subjects, not their own.",
  "Before any file: ideas in the chat, then the chosen story told beat by beat until the owner says yes (fv-plot).",
  'carrier: what stays, what changes it, why; or "nothing stays, because".',
  "Use real material first. Invent no facts, products or quotes unless the user asks for fiction.",
  "technique: from fv-connect, fv-shapes or fv-techniques, or your own; and why it carries the subject (D78).",
  "medium: what each part is made with, and why it shows what happens best (D65).",
  `Write concepts.md and concept.json ({"options": […]}, at least ${CONCEPT_MIN_OPTIONS}); offer every option: --option <id>=<sentence>.`,
  `Fill: ${fields}.`,
  "Each field is one line, except id (words joined by -) and material: real things it will show; [] when there are none.",
  'Each item is {"what", "path"} or {"what", "url"}; a path is a file in the film folder.',
  "Before submit: the fv-concept critic (critic: {by: critic|author, failed: [{question, why}] or []}), sketches.",
];
