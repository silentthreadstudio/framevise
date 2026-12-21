/**
 * Is the installed app the build in out/? Bundle id and version alone can't tell: every build is 0.0.0 for
 * now, so a stale install of an older build would pass. The CDHash (the hash of the code signature's code
 * directory, ad-hoc here) changes with every build. Pure: tap.ts reads the apps.
 */

export interface AppIdentity {
  bundleId: string;
  version: string;
  cdHash: string;
}

/** The CDHash from what `codesign -dvvv <app>` prints (on stderr), not the CandidateCDHash lines. */
export function cdHashOf(codesignOutput: string): string {
  const m = /^CDHash=([0-9a-f]{40})$/m.exec(codesignOutput);
  if (!m?.[1]) throw new Error("codesign printed no CDHash: is the app signed (ad-hoc at least)?");
  return m[1];
}

/** The fields on which the installed app differs from the build; empty when it is the same build. */
export function differences(built: AppIdentity, installed: AppIdentity): (keyof AppIdentity)[] {
  return (["bundleId", "version", "cdHash"] as const).filter(
    (key) => built[key] !== installed[key],
  );
}
