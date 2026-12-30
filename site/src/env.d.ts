interface ImportMetaEnv {
  readonly PUBLIC_FILMS_URL?: string;
  /** Both are set by scripts/astro-films.mjs. */
  readonly SHOW_UNCHECKED: boolean;
  readonly FILMS_THERE: string[];
}
