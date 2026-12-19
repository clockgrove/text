import type { BrowserScope } from "@clockgrove/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface Thing {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

/** The structured answer of start_game, act, state, view_act and view_state. */
export interface Answer {
  readonly outcome:
    | "done"
    | "not-understood"
    | "impossible"
    | "no-effect"
    | "needs-clarification"
    | "ended";
  readonly message: string;
  readonly code?: string;
  readonly reason?: string;
  readonly gameId?: string;
  readonly turn?: number;
  readonly score?: number;
  readonly status?: "playing" | "won";
  readonly place?: { name: string; description: string } | { code: string; reason: string };
  readonly exits?: readonly { name: string; leadsTo: string }[];
  readonly things?: readonly Thing[];
  readonly carrying?: readonly Thing[];
  readonly since?: {
    readonly sounds: readonly string[];
    readonly changes: readonly string[];
    readonly found: readonly Thing[];
  };
}

/**
 * The world to reach live: its origin, whether a player (not a guest) is signed in, and the place in the world
 * the server found for that player. The player's token never reaches the view through it.
 */
export interface Session {
  readonly origin: string;
  readonly player: boolean;
  readonly scope: BrowserScope | null;
}

/** The world's answer to a connection-ticket request the server made with the player's token. */
export interface TicketAnswer {
  readonly status: number;
  readonly answer: unknown;
}

export interface Bridge {
  readonly kind: "app" | "page";
  start(): Promise<Answer>;
  act(gameId: string, command: string): Promise<Answer>;
  state(gameId: string): Promise<Answer>;
  session(): Promise<Session>;
  /** A short-lived ticket for the live feed's socket at `scope`, fetched by the server. */
  ticket(scope: BrowserScope): Promise<TicketAnswer>;
  share?(text: string): Promise<void>;
  seen?(summary: string): Promise<void>;
  /** Later results of the game's tools that the chat host forwards to the app. */
  onAnswer?: (answer: Answer) => void;
}

interface ToolResult {
  readonly structuredContent?: Record<string, unknown> | undefined;
  readonly content?: readonly { type: string; text?: string }[] | undefined;
  readonly isError?: boolean | undefined;
}

function text(result: ToolResult): string {
  return (result.content ?? [])
    .map((block) => (block.type === "text" ? (block.text ?? "") : ""))
    .join(" ")
    .trim();
}

function toAnswer(result: ToolResult): Answer {
  const structured = result.structuredContent;
  if (structured && typeof structured.message === "string") return structured as unknown as Answer;
  return { outcome: "impossible", message: text(result) || "The server gave no answer." };
}

function toSession(result: ToolResult): Session {
  const structured = result.structuredContent ?? {};
  if (result.isError || typeof structured.origin !== "string")
    throw new Error(text(result) || "The server did not say where the world is.");
  const scope = structured.scope;
  return {
    origin: structured.origin,
    player: structured.player === true,
    scope: typeof scope === "object" && scope !== null ? (scope as BrowserScope) : null,
  };
}

function toTicket(result: ToolResult): TicketAnswer {
  const structured = result.structuredContent ?? {};
  if (result.isError || typeof structured.status !== "number")
    throw new Error(text(result) || "The server gave no ticket.");
  return { status: structured.status, answer: structured.answer };
}

function scopeArguments(scope: BrowserScope): Record<string, string> {
  const { tenantId, worldId, timelineId, spaceId } = scope;
  return { tenantId, worldId, timelineId, spaceId };
}

/** True inside a chat app's MCP Apps frame. */
export function insideHost(): boolean {
  return window.parent !== window;
}

/** The MCP App bridge: the host forwards start_game's result and relays the view's own tool calls. */
export function appBridge(): Bridge {
  const app = new App({ name: "Clockgrove", version: "1.0.0" });
  let resolveStart: ((answer: Answer) => void) | undefined;
  const started = new Promise<Answer>((resolve) => {
    resolveStart = resolve;
  });
  let hasGame = false;
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
    (await app.callServerTool({ name, arguments: args })) as ToolResult;

  const bridge: Bridge = {
    kind: "app",
    async start() {
      await app.connect();
      const first = await started;
      if (first.place === undefined && first.gameId !== undefined) {
        return { ...(await bridge.state(first.gameId)), gameId: first.gameId };
      }
      return first;
    },
    async act(gameId, command) {
      return toAnswer(await call("view_act", { game_id: gameId, command }));
    },
    async state(gameId) {
      return toAnswer(await call("view_state", { game_id: gameId }));
    },
    async session() {
      return toSession(await call("view_session", {}));
    },
    async ticket(scope) {
      return toTicket(await call("view_ticket", scopeArguments(scope)));
    },
    async share(message) {
      await app.sendMessage({ role: "user", content: [{ type: "text", text: message }] });
    },
    async seen(summary) {
      await app.updateModelContext({ content: [{ type: "text", text: summary }] });
    },
  };
  app.ontoolresult = (result) => {
    const answer = toAnswer(result as ToolResult);
    if (!hasGame && answer.gameId !== undefined) {
      hasGame = true;
      resolveStart?.(answer);
    } else if (hasGame) {
      bridge.onAnswer?.(answer);
    }
  };
  return bridge;
}

/** The standalone page's bridge: an MCP client of this server's `/mcp`, signed in with the player's token. */
export function pageBridge(playerToken: string): Bridge {
  // The player's token lives only here, in memory, for as long as the page is open.
  const token = playerToken === "" ? null : playerToken;
  let client: Promise<Client> | undefined;
  const connected = (): Promise<Client> => {
    client ??= (async () => {
      const headers: Record<string, string> = {};
      if (token !== null) headers.Authorization = `Bearer ${token}`;
      const transport = new StreamableHTTPClientTransport(new URL("/mcp", location.href), {
        requestInit: { headers },
      });
      const created = new Client({ name: "clockgrove-view", version: "1.0.0" });
      await created.connect(transport);
      return created;
    })();
    client.catch(() => {
      client = undefined;
    });
    return client;
  };
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
    (await (await connected()).callTool({ name, arguments: args })) as ToolResult;
  return {
    kind: "page",
    async start() {
      return toAnswer(await call("start_game", {}));
    },
    async act(gameId, command) {
      return toAnswer(await call("view_act", { game_id: gameId, command }));
    },
    async state(gameId) {
      return toAnswer(await call("view_state", { game_id: gameId }));
    },
    async session() {
      return toSession(await call("view_session", {}));
    },
    async ticket(scope) {
      return toTicket(await call("view_ticket", scopeArguments(scope)));
    },
  };
}
