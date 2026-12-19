/**
 * Review frames must be drawn in sRGB (ADR 004, spike condition 2). On Electron 45 under macOS the switch only
 * works on the real command line, not through `app.commandLine.appendSwitch`, so the app relaunches itself once
 * with it.
 */

export const SRGB_SWITCH = "--force-color-profile=srgb";

/**
 * Set in the environment before the relaunch; the new process inherits it. If the switch ever failed to reach
 * the new process's argv, this still stops a second relaunch, so the app can never relaunch in a loop.
 */
export const SRGB_RELAUNCHED = "FRAMEVISE_SRGB_RELAUNCHED";

/**
 * The arguments to relaunch with (`app.relaunch({ args })`), or undefined when this process already draws in
 * sRGB or was itself relaunched for it. `args` is `process.argv.slice(1)`; `carry` are deep links received
 * before the relaunch, which would otherwise be lost with this process.
 */
export function srgbRelaunchArgs(
  args: readonly string[],
  carry: readonly string[] = [],
  env: Record<string, string | undefined> = {},
): string[] | undefined {
  if (args.includes(SRGB_SWITCH) || env[SRGB_RELAUNCHED] === "1") return undefined;
  return [...args, ...carry.filter((link) => !args.includes(link)), SRGB_SWITCH];
}
