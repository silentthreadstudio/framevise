/**
 * Issues found in release.json and .fv/install.json. Like the film (ADR 002), each file is checked in
 * two steps: its shape, which the emitted JSON Schema mirrors, then the rules JSON Schema cannot
 * express, such as a path listed twice.
 */
import type { z } from "zod";

export type ManifestRule = "shape" | "duplicate-id" | "duplicate-path" | "duplicate-entry";

export interface ManifestIssue {
  rule: ManifestRule;
  /** Where in the file, as a JSON Pointer. */
  path: string;
  message: string;
}

const pointer = (path: readonly PropertyKey[]) =>
  path.map((p) => `/${String(p).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

export function shapeIssues(error: z.ZodError): ManifestIssue[] {
  return error.issues.map((i) => ({ rule: "shape", path: pointer(i.path), message: i.message }));
}

/** One issue for each item whose key an earlier item in the list already used. */
export function duplicateIssues<T>(
  items: readonly T[],
  key: (item: T) => string,
  issue: (item: T, index: number) => ManifestIssue,
): ManifestIssue[] {
  const seen = new Set<string>();
  const issues: ManifestIssue[] = [];
  items.forEach((item, i) => {
    const k = key(item);
    if (seen.has(k)) issues.push(issue(item, i));
    seen.add(k);
  });
  return issues;
}
