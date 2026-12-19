/**
 * Review frames must be drawn in sRGB (ADR 004, spike condition 2). On Electron 45 under macOS the switch only
 * works on the real command line, not through `app.commandLine.appendSwitch`, so the app relaunches itself once
 * with it.
 */

export const SRGB_SWITCH = "--force-color-profile=srgb";

/**
 * The arguments to relaunch with (`app.relaunch({ args })`), or undefined when this process already draws in
 * sRGB. `args` is `process.argv.slice(1)`; `carry` are deep links received before the relaunch, which would
 * otherwise be lost with this process.
 */
export function srgbRelaunchArgs(
  args: readonly string[],
  carry: readonly string[] = [],
): string[] | undefined {
  if (args.includes(SRGB_SWITCH)) return undefined;
  return [...args, ...carry.filter((link) => !args.includes(link)), SRGB_SWITCH];
}
