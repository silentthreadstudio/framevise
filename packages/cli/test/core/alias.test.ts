/** The `fv` alias is linked beside `framevise` only when no `fv` is on the PATH (D15). */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { linkAlias } from "../../src/main.ts";

/** Runs `fn` with a bin folder holding `framevise` and an empty folder for other tools. */
function withBin(fn: (bin: string, other: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "fv-alias-"));
  const bin = join(root, "bin");
  const other = join(root, "other");
  mkdirSync(bin);
  mkdirSync(other);
  script(join(bin, "framevise"));
  try {
    fn(bin, other);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function script(file: string): void {
  writeFileSync(file, "#!/bin/sh\nexit 0\n");
  chmodSync(file, 0o755);
}

test("links fv to framevise when no fv is on the PATH", () =>
  withBin((bin, other) => {
    assert.equal(linkAlias(bin, [other, bin].join(delimiter)), "fv");
    assert.equal(readlinkSync(join(bin, "fv")), "framevise");
  }));

test("skips the link when a fake fv is on the PATH", () =>
  withBin((bin, other) => {
    script(join(other, "fv"));
    assert.equal(linkAlias(bin, [other, bin].join(delimiter)), "framevise");
    assert.equal(existsSync(join(bin, "fv")), false);
  }));

test("a file named fv that is not executable does not count", () =>
  withBin((bin, other) => {
    writeFileSync(join(other, "fv"), "not a program");
    assert.equal(linkAlias(bin, other), "fv");
  }));

test("linking again keeps its own link and answers fv", () =>
  withBin((bin, other) => {
    const path = [bin, other].join(delimiter);
    assert.equal(linkAlias(bin, path), "fv");
    assert.equal(linkAlias(bin, path), "fv");
    assert.equal(readlinkSync(join(bin, "fv")), "framevise");
  }));

test("an fv already in the bin folder that is not the link is left alone", () =>
  withBin((bin, other) => {
    writeFileSync(join(bin, "fv"), "someone else's");
    assert.equal(linkAlias(bin, other), "framevise");
  }));

test("answers framevise when a foreign fv appears earlier on the PATH after linking", () =>
  withBin((bin, other) => {
    assert.equal(linkAlias(bin, bin), "fv");
    script(join(other, "fv"));
    assert.equal(linkAlias(bin, [other, bin].join(delimiter)), "framevise");
  }));

test("answers framevise when a foreign fv appears later on the PATH after linking", () =>
  withBin((bin, other) => {
    assert.equal(linkAlias(bin, bin), "fv");
    script(join(other, "fv"));
    assert.equal(linkAlias(bin, [bin, other].join(delimiter)), "framevise");
  }));

test("answers framevise when the bin folder is missing", () =>
  withBin((bin, other) => {
    const gone = join(bin, "missing");
    assert.equal(linkAlias(gone, other), "framevise");
    assert.equal(existsSync(gone), false);
  }));
