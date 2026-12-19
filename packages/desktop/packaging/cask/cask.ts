/** The Homebrew cask for a local build of Framevise.app (unsigned, D21). Pure: tap.ts writes it. */

export interface CaskInput {
  version: string;
  sha256: string;
  /** Absolute path of the built DMG. */
  dmg: string;
}

export const CASK_TOKEN = "framevise";
/** The local tap: a folder in this Mac's Homebrew (`Library/Taps/local/homebrew-framevise`), never pushed. */
export const TAP = "local/framevise";

export function cask({ version, sha256, dmg }: CaskInput): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`not a SHA-256: ${sha256}`);
  if (!dmg.startsWith("/")) throw new Error(`the DMG path must be absolute: ${dmg}`);
  const url = new URL(`file://${dmg}`).href;
  return `cask "${CASK_TOKEN}" do
  version "${version}"
  sha256 "${sha256}"

  url "${url}"
  name "Framevise"
  desc "Director's room for framevise films"
  homepage "https://github.com/silentthreadstudio/framevise"

  depends_on arch: :arm64

  app "Framevise.app"
end
`;
}
