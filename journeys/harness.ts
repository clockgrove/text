// What the journeys share: the session global setup started, the keeper made to speak through the
// protocol so the player perceives something no model turn produced, and the scene socket dropped on demand.
import { decodeBrowserScope, decodeOpaqueId, WorldClient } from "@clockgrove/client";
import type { BrowserContext, FrameLocator, Locator, Page, WebSocketRoute } from "@playwright/test";

/** What journeys/setup.ts started, from its JOURNEY_SESSION. */
export interface Served {
  /** The standalone page. */
  readonly page: string;
  readonly mcp: string;
  /** The reference MCP Apps host. */
  readonly host: string;
  readonly origin: string;
  readonly scope: unknown;
  readonly player: string;
  readonly owner: string;
}

export function served(): Served {
  const session = process.env.JOURNEY_SESSION;
  if (session === undefined) throw new Error("journeys/setup.ts did not run");
  return JSON.parse(session) as Served;
}

/** The ferry keeper of the test pack, a resident beside the player in the world's space. */
const KEEPER = decodeOpaqueId("brief.actor-1", "ObjectId");

let lines = 0;

/** `text` made unique to this run, so each line is found exactly once. */
export function unique(text: string): string {
  lines += 1;
  return `${text}, mark ${Date.now().toString(36)}${lines}.`;
}

/**
 * Makes the keeper say `text` aloud through the world's say interaction. The owner asks first; a dev
 * world whose owner has no persona to speak through refuses, and then the player's own sign-in asks.
 */
export async function keeperSays(text: string): Promise<void> {
  const session = served();
  const world = new WorldClient(session.origin);
  const scope = decodeBrowserScope(session.scope);
  const refusals: string[] = [];
  for (const credential of [session.owner, session.player]) {
    const receipt = await world.say(
      { credential: () => Promise.resolve(credential), scope },
      KEEPER,
      text,
    );
    if (!("refused" in receipt)) return;
    refusals.push(receipt.refused);
  }
  throw new Error(`the keeper was not made to speak: ${refusals.join(", ")}`);
}

/** Routes every WebSocket of `context` (only the scene feed opens one) so a journey can cut it. */
export async function sceneLine(context: BrowserContext) {
  const open = new Set<WebSocketRoute>();
  let cut = false;
  await context.routeWebSocket(
    () => true,
    (socket) => {
      if (cut) {
        void socket.close({ code: 1001, reason: "journey: offline" });
        return;
      }
      socket.connectToServer();
      open.add(socket);
      socket.onClose(() => open.delete(socket));
    },
  );
  return {
    /** Closes the feed and refuses every reconnection until `restore`. */
    async drop(): Promise<void> {
      cut = true;
      await Promise.all([...open].map((socket) => socket.close({ code: 1001, reason: "journey" })));
      open.clear();
    },
    restore(): void {
      cut = false;
    },
  };
}

/** How many times `needle` occurs in `text`. */
export function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** Presses Tab until `target` has focus, as a keyboard-only player reaches it. */
export async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((element) => element === element.ownerDocument.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${target}`);
}

/** The view's controls, in the standalone page or in the host's frame. */
export function viewOf(root: Page | FrameLocator) {
  return {
    log: root.getByRole("log", { name: "Transcript" }),
    input: root.getByRole("textbox", { name: "What do you do?" }),
    status: root.locator("#status"),
    /** Every entry of the transcript. */
    entries: root.locator("#transcript > ol > li"),
    /** The answers to what the player typed, described again or not. */
    answers: root.locator("#transcript > ol > li.answer"),
    /** The entries "describe again" added. */
    again: root.locator("#transcript > ol > li.again"),
    /** The view's own notes (mutes, shares), never a world event. */
    notes: root.locator("#transcript > ol > li.note"),
    /** How many live events the mutes have hidden: "N hidden". */
    mutedCount: root.locator("#muted-count"),
    /** The 1.5 s send window: "Sending “…” — Escape to cancel" with its Cancel button. */
    pending: root.locator("#pending"),
  };
}

/** The view_act calls the page sends (from the page itself or from the host's MCP client). */
export function actsOf(page: Page): string[] {
  const acts: string[] = [];
  page.on("request", (sent) => {
    const body = sent.method() === "POST" && sent.url().endsWith("/mcp") ? sent.postData() : null;
    if (body?.includes('"view_act"')) {
      const command = /"command":"((?:[^"\\]|\\.)*)"/u.exec(body)?.[1];
      if (command !== undefined) acts.push(JSON.parse(`"${command}"`) as string);
    }
  });
  return acts;
}
