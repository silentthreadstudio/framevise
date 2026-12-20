/** engine/manifest: the film's append-only asset ledger, and the lab's lines coerced into it. */
export { assetIdOf, kindOf, type LabLineInput, labAsset, labFiles } from "./lab.ts";
export { capabilityOf, fromBackend, fromOldLine, providerOfTool } from "./legacy.ts";
export { appendAssets, MANIFEST, readManifest } from "./write.ts";
