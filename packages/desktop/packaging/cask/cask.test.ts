import { describe, expect, test } from "bun:test";
import { cask } from "./cask.ts";

const SHA = "a".repeat(64);

describe("cask", () => {
  test("installs the real Framevise.app from the DMG on disk, at the build's version", () => {
    const rb = cask({ version: "0.0.0", sha256: SHA, dmg: "/repo/out/Framevise-0.0.0-arm64.dmg" });
    expect(rb).toContain('cask "framevise" do');
    expect(rb).toContain('version "0.0.0"');
    expect(rb).toContain(`sha256 "${SHA}"`);
    expect(rb).toContain('url "file:///repo/out/Framevise-0.0.0-arm64.dmg"');
    expect(rb).toContain('app "Framevise.app"');
  });

  test("percent-encodes a DMG path with spaces", () => {
    const rb = cask({ version: "1.2.3", sha256: SHA, dmg: "/Users/me/My Work/Framevise.dmg" });
    expect(rb).toContain('url "file:///Users/me/My%20Work/Framevise.dmg"');
  });

  test("refuses a checksum that is not a SHA-256 and a relative DMG path", () => {
    expect(() => cask({ version: "0.0.0", sha256: "abc", dmg: "/x.dmg" })).toThrow("SHA-256");
    expect(() => cask({ version: "0.0.0", sha256: SHA, dmg: "out/x.dmg" })).toThrow("absolute");
  });
});
