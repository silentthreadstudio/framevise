/**
 * The install profile a plan renders with: the answers `framevise install` saved in
 * `.fv/profile.json` that change what a host gets (plan § 5.3).
 */
import { AbsoluteDir, InstallScope, MusicProvider, VoiceProvider } from "@framevise/spec";
import { z } from "zod";

export const Profile = z.strictObject({
  cli: z.strictObject({
    /** The binary every generated rule and permission calls. */
    name: z.literal("framevise"),
    /** True when the installer linked the `fv` alias (D15); only then is `fv` allowed too. */
    fvLinked: z.boolean(),
  }),
  /** False when the owner declined (`--no-permissions`): the plan then allows no CLI calls. */
  permissions: z.boolean(),
  /**
   * Where the plan lands. For a user it is agents and skills and nothing else: his settings hold in
   * every folder and stay as they are, so what a project gets there goes into the agents' pages.
   */
  scope: InstallScope,
  /** User scope: the host's config folder, where the links in an agent's page then lead. */
  root: AbsoluteDir.optional(),
  /** The opt-in Claude Code Stop hook (D6). OpenCode has no blocking stop hook and ignores it. */
  stopHook: z.boolean(),
  /** A model for every agent on this host: a Claude alias, or OpenCode `provider/model#variant`. */
  model: z.string().min(1).optional(),
  /** The saved voice and music defaults, for skills and rules to render; absent until chosen. */
  voice: VoiceProvider.optional(),
  music: MusicProvider.optional(),
});
export type Profile = z.infer<typeof Profile>;
