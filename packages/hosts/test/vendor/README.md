# Vendored schemas

`opencode-config.schema.json` is OpenCode's published config schema. The golden test checks every
generated OpenCode agent against its `$defs/Config.AgentEncoded`, so the test never fetches anything.

- Source: https://opencode.ai/config.json
- Fetched: 2026-12-19 (ETag `"a0a6bd19b8711e4bbd0d9a107f0cbd7f"`). OpenCode 2.6.4, released
  2026-12-18, was the latest release then.
- Changes: reformatted with Biome. The JSON value is unchanged.
- Pin: `sha256(canonicalJson(schema))` is
  `331f1fe33a99299a3f044b8f8eb1428968d12159c6f852ce8be0ebe409b288ea`. The test checks this hash, so an
  edit to the copy fails it.

To update the copy, fetch the schema again, format it with Biome, and change the date, the ETag and the
pin here and in `test/opencode-schema.test.ts`.
