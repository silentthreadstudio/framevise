/**
 * The install profile a plan renders with: the answers `framevise install` saved in
 * `.fv/profile.json` that change what a host gets (plan § 5.3).
 */
import { z } from "zod";

export const Profile = z.strictObject({
  cli: z.strictObject({
    /** The binary every generated rule and permission calls. */
    name: z.literal("framevise"),
    /** True when the installer linked the `fv` alias (D15); only then is `fv` allowed too. */
    fvLinked: z.boolean(),
  }),
  /** The opt-in Claude Code Stop hook (D6). OpenCode has no blocking stop hook and ignores it. */
  stopHook: z.boolean(),
  /** A model for every agent on this host: a Claude alias, or OpenCode `provider/model#variant`. */
  model: z.string().min(1).optional(),
});
export type Profile = z.infer<typeof Profile>;
