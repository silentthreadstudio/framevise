/** Writes the emitted JSON Schema files to packages/spec/schema/, formatted by Biome. Run: bun run schema */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jsonSchemas } from "../src/schema.ts";

const dir = join(import.meta.dirname, "..", "schema");
mkdirSync(dir, { recursive: true });
for (const [file, schema] of Object.entries(jsonSchemas())) {
  writeFileSync(join(dir, file), `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`wrote schema/${file}`);
}
const biome = join(import.meta.dirname, "..", "..", "..", "node_modules", ".bin", "biome");
execFileSync(biome, ["format", "--write", dir], { stdio: "inherit" });
