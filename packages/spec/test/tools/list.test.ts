/** The files framevise fetches: each from its maker, over https, and with a sum to compare. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesOf, megabytes, TOOLS } from "../../src/index.ts";

const fetches = TOOLS.flatMap(({ id, darwin, linux }) =>
  [darwin, linux].flatMap((system) => (system?.fetch ? [{ id, system, fetch: system.fetch }] : [])),
);

const MAKERS = [
  "ffmpeg.martin-riedl.de",
  "storage.googleapis.com",
  "github.com",
  "registry.npmjs.org",
];

test("every file has an address of its maker and a whole sum", () => {
  assert.ok(fetches.length > 0);
  for (const { url, sum, bytes } of fetches.flatMap(({ fetch }) => fetch.files)) {
    const { protocol, host } = new URL(url);
    assert.ok(protocol === "https:" && MAKERS.includes(host), url);
    assert.match(sum, /^(sha256-[0-9a-f]{64}|sha512-[A-Za-z0-9+/]{86}==)$/, url);
    assert.ok(Number.isInteger(bytes) && bytes > 0, url);
  }
});

test("the size a person reads is the size of the files", () => {
  for (const { id, system, fetch } of fetches) {
    // What uv fetches in turn is added in its own words.
    if (id === "uv") continue;
    assert.ok(system.size?.startsWith(`${megabytes(bytesOf(fetch.files))} to fetch, `), id);
  }
});

test("each film library is fetched at the version of the list, with what it needs", () => {
  const { parts = [], darwin } = TOOLS.find(({ id }) => id === "film-tools") ?? {};
  const files = darwin?.fetch?.files ?? [];
  for (const { name, version } of parts) {
    assert.ok(
      files.some((file) => file.part === name && file.name === `${name} ${version}`),
      name,
    );
  }
  const names = parts.map(({ name }) => name);
  assert.ok(files.every(({ part = "" }) => names.includes(part)));
});
