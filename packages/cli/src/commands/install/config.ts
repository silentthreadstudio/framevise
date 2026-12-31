/**
 * The config files framevise shares with the user (`.claude/settings.json`, `opencode.jsonc`). Only
 * framevise's array elements and single values are added or taken out; every other key stays. A file is edited as
 * plain JSON, so one holding comments or trailing commas is refused rather than rewritten without
 * them. A file left empty once framevise's elements are gone is deleted, as is any container
 * framevise's elements leave empty.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { canonicalJson, type JsonValue, sha256 } from "@framevise/hosts";
import { Refusal } from "./scope.ts";

type JsonObject = { [key: string]: JsonValue };

/** A config file loaded for editing; `dirty` once an element went in or out. */
export interface ConfigDoc {
  file: string;
  doc: JsonObject;
  dirty: boolean;
}

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function loadConfig(file: string, shown: string): ConfigDoc {
  if (!existsSync(file)) return { file, doc: {}, dirty: false };
  let doc: JsonValue;
  try {
    doc = JSON.parse(readFileSync(file, "utf8")) as JsonValue;
  } catch {
    throw new Refusal(
      `${shown} is not plain JSON (comments or trailing commas?): framevise edits it only as ` +
        "plain JSON so nothing in it is lost; remove them, then run this again",
    );
  }
  if (!isObject(doc)) throw new Refusal(`${shown} must hold a JSON object`);
  return { file, doc, dirty: false };
}

const segments = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));

/** The value at `pointer`; undefined when it, or an object on the way to it, is not there. */
export function valueAt(config: ConfigDoc, pointer: string): JsonValue | undefined {
  return segments(pointer).reduce<JsonValue | undefined>(
    (at, key) => (isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined),
    config.doc,
  );
}

/** Sets a top-level key that is not there yet; true when it was set. */
export function setSingle(config: ConfigDoc, pointer: string, value: JsonValue): boolean {
  if (valueAt(config, pointer) !== undefined) return false;
  config.doc[segments(pointer)[0] as string] = value;
  config.dirty = true;
  return true;
}

/** Takes out a top-level key while it still holds the recorded value; true when it did. */
export function removeSingle(config: ConfigDoc, pointer: string, hash: string): boolean {
  if (!holds(config, pointer, hash)) return false;
  delete config.doc[segments(pointer)[0] as string];
  config.dirty = true;
  return true;
}

/** The array at `pointer`, created (with its parents) when `create` is set; undefined when absent. */
function arrayAt(config: ConfigDoc, pointer: string, create: boolean): JsonValue[] | undefined {
  const keys = segments(pointer);
  let at: JsonObject = config.doc;
  for (const [i, key] of keys.entries()) {
    const last = i === keys.length - 1;
    let next = Object.hasOwn(at, key) ? at[key] : undefined;
    if (next === undefined) {
      if (!create) return undefined;
      next = last ? [] : {};
      at[key] = next;
    }
    if (last) {
      if (!Array.isArray(next)) throw new Refusal(`${config.file}: ${pointer} is not a list`);
      return next;
    }
    if (!isObject(next)) throw new Refusal(`${config.file}: ${pointer} is not inside objects`);
    at = next;
  }
  throw new Refusal(`${config.file}: ${pointer} names no list`);
}

const hashOf = (value: JsonValue) => sha256(canonicalJson(value));

/** Whether the value at `pointer` is the one with this hash. */
export function holds(config: ConfigDoc, pointer: string, hash: string): boolean {
  const value = valueAt(config, pointer);
  return value !== undefined && hashOf(value) === hash;
}

/** The index of the element with this hash, trying `hint` first; -1 when none. */
export function indexOf(config: ConfigDoc, pointer: string, hash: string, hint?: number): number {
  const list = arrayAt(config, pointer, false) ?? [];
  const hinted = hint === undefined ? undefined : list[hint];
  if (hinted !== undefined && hashOf(hinted) === hash) return hint as number;
  return list.findIndex((v) => hashOf(v) === hash);
}

/** Appends `value` at `pointer` unless an equal element is there; true when it was added. */
export function addElement(config: ConfigDoc, pointer: string, value: JsonValue): boolean {
  if (indexOf(config, pointer, hashOf(value)) >= 0) return false;
  arrayAt(config, pointer, true)?.push(value);
  config.dirty = true;
  return true;
}

/**
 * Takes out the element with this hash (at `hint` when it is still there), then empty containers;
 * true when it was there to take out.
 */
export function removeElement(
  config: ConfigDoc,
  pointer: string,
  hash: string,
  hint: number,
): boolean {
  const at = indexOf(config, pointer, hash, hint);
  if (at < 0) return false;
  arrayAt(config, pointer, false)?.splice(at, 1);
  config.dirty = true;
  dropEmpty(config, pointer);
  return true;
}

/** A hook that calls framevise, under either of its names. */
const OUR_HOOK = /^(?:framevise|fv) hook\b/;

/**
 * Takes out of the hooks at `pointer` those that call framevise, whatever else about them was edited
 * by hand; another command in the same entry stays. True when there was one.
 */
export function removeOurHooks(config: ConfigDoc, pointer: string): boolean {
  const list = pointer.startsWith("/hooks/") ? arrayAt(config, pointer, false) : undefined;
  if (list === undefined) return false;
  let found = false;
  const left = list.filter((entry) => {
    if (!isObject(entry) || !Array.isArray(entry.hooks)) return true;
    const others = entry.hooks.filter(
      (hook) =>
        !(isObject(hook) && typeof hook.command === "string" && OUR_HOOK.test(hook.command)),
    );
    if (others.length === entry.hooks.length) return true;
    found = true;
    entry.hooks = others;
    return others.length > 0;
  });
  if (!found) return false;
  list.splice(0, list.length, ...left);
  config.dirty = true;
  dropEmpty(config, pointer);
  return true;
}

/** Takes out the containers on the way to `pointer` that are empty now, from the inside out. */
function dropEmpty(config: ConfigDoc, pointer: string): void {
  const keys = segments(pointer);
  for (let depth = keys.length; depth > 0; depth--) {
    const parent = keys
      .slice(0, depth - 1)
      .reduce<JsonValue>((v, k) => (v as JsonObject)[k] as JsonValue, config.doc);
    const key = keys[depth - 1] as string;
    const value = (parent as JsonObject)[key];
    const empty = Array.isArray(value)
      ? value.length === 0
      : isObject(value) && Object.keys(value).length === 0;
    if (!empty) break;
    delete (parent as JsonObject)[key];
  }
}

/** Writes a changed file as 2-space JSON, or deletes it when nothing is left in it. */
export function saveConfig(config: ConfigDoc): "written" | "deleted" | "unchanged" {
  if (!config.dirty) return "unchanged";
  if (Object.keys(config.doc).length === 0) {
    rmSync(config.file, { force: true });
    return "deleted";
  }
  mkdirSync(dirname(config.file), { recursive: true });
  writeFileSync(config.file, `${JSON.stringify(config.doc, null, 2)}\n`);
  return "written";
}
