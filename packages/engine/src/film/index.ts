/** engine/film: reading a film folder safely, and importing the hash map lab into a new one. */

export { inside } from "./confine.ts";
export {
  discardImport,
  type HashmapImport,
  hashmapFolders,
  type ImportedWork,
  importHashmap,
} from "./hashmap.ts";
export { type FilmFolder, readFilm, readFilmFile, readFilmJson } from "./read.ts";
export { textSelectors } from "./selectors.ts";
export { importedDefinition } from "./stages.ts";
