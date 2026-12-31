/**
 * How big a film is meant to be. The user says it with the intent, film.json keeps it, and how long a
 * step may take and what a plan has to hold follow from it.
 */
import { z } from "zod";

/** `small` is one idea told well; a `showpiece` brings something new to see all the way through. */
export const FilmSize = z.enum(["small", "showpiece"]);
export type FilmSize = z.infer<typeof FilmSize>;
