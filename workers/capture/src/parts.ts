/**
 * No script reaches the shadow root of the browser's own parts of an element (`::details-content`,
 * `::placeholder`, the bar of a `progress`), or a closed one the page's markup declares. The
 * browser's protocol hands them over: each goes to its document, which times what runs there as it
 * does the rest (`endings.ts`). Its `Animation` domain would list them too, but enabling it takes
 * the page down as it navigates.
 */
import type { CDPSession, Page } from "playwright-core";

/** Gives each document the shadow roots of what has been added since the last call. */
export type Parts = () => Promise<void>;

type Node = Awaited<ReturnType<typeof describe>>;

const describe = async (session: CDPSession, objectId: string) =>
  (await session.send("DOM.describeNode", { objectId, depth: -1, pierce: true })).node;

/** Every shadow root under `node`, its frames' included. */
function shadowRoots(node: Node, into: number[] = []): number[] {
  for (const root of node.shadowRoots ?? []) {
    into.push(root.backendNodeId);
    shadowRoots(root, into);
  }
  for (const child of node.children ?? []) shadowRoots(child, into);
  if (node.contentDocument) shadowRoots(node.contentDocument, into);
  return into;
}

const objectGroup = "parts";

/** Call after every other session that says the browser's clock for animations stands still. */
export async function watchParts(page: Page): Promise<Parts> {
  const session = await page.context().newCDPSession(page);
  // The last session attached is the one whose word a new document goes by (`navigation.ts`).
  await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const hand = async (objectId: string) => {
    for (const backendNodeId of shadowRoots(await describe(session, objectId))) {
      const { object } = await session.send("DOM.resolveNode", { backendNodeId, objectGroup });
      if (!object.objectId) continue;
      await session.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: "function () { this.ownerDocument.defaultView?.__root?.(this); }",
      });
    }
  };
  return async () => {
    const expression = "window.__ends?.unseen()";
    const { result } = await session.send("Runtime.evaluate", { expression, objectGroup });
    if (!result.objectId) return;
    const { objectId } = result;
    const listed = await session.send("Runtime.getProperties", { objectId, ownProperties: true });
    for (const { name, value } of listed.result) {
      // One the page has taken away since has nothing left to time.
      if (/^\d+$/.test(name) && value?.objectId) await hand(value.objectId).catch(() => {});
    }
    await session.send("Runtime.releaseObjectGroup", { objectGroup });
  };
}
