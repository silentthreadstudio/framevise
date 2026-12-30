/**
 * The one program that is shipped: called with `serve` it is the engine, with anything else the
 * command. Each is loaded only when it is the one that runs.
 */
export {};

if (process.argv[2] === "serve") {
  await import("../../packages/engine/src/main.ts");
} else {
  const { main } = await import("../../packages/cli/src/main.ts");
  process.exitCode = await main(process.argv.slice(2));
}
