// The MCP server: one action tool and three read-only tools over a shared set of games, served over stdio
// or stateless streamable HTTP.
import { randomBytes } from "node:crypto";
import { createServer as createHttp, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { ContractDecodeError, type TraceOptions, w3cTraceparent } from "@clockgrove/client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { COMMON_WORDS } from "./commands.ts";
import { Games } from "./games.ts";
import type { Rendered } from "./render.ts";

declare global {
  // The MCP SDK's types name the DOM's HeadersInit, which this Node-only build's libraries leave out.
  type HeadersInit = Headers | Record<string, string> | [string, string][];
}

const thing = z.object({ id: z.string(), name: z.string() });
const outputSchema = {
  outcome: z.enum([
    "done",
    "not-understood",
    "impossible",
    "no-effect",
    "needs-clarification",
    "ended",
  ]),
  message: z.string(),
  code: z.string().optional(),
  reason: z.string().optional(),
  gameId: z.string().optional(),
  recognised: z.array(z.string()).optional(),
  turn: z.number().int().optional(),
  score: z.number().int().optional(),
  status: z.enum(["playing", "won"]).optional(),
  place: z
    .union([
      z.object({ name: z.string(), description: z.string() }),
      z.object({ code: z.string(), reason: z.string() }),
    ])
    .optional(),
  exits: z.array(z.object({ name: z.string(), leadsTo: z.string().optional() })).optional(),
  things: z.array(thing.extend({ description: z.string() })).optional(),
  carrying: z.array(thing).optional(),
  since: z
    .object({ sounds: z.array(z.string()), changes: z.array(z.string()), found: z.array(thing) })
    .optional(),
  why: z
    .object({
      refusal: z
        .object({ code: z.string(), reason: z.string(), rule: z.string().optional() })
        .nullable(),
      score: z.number().int(),
      points: z.array(z.string()),
    })
    .optional(),
  recap: z.object({ actions: z.array(z.string()), omitted: z.number().int() }).optional(),
};

const gameId = z.string().describe("The game id start_game returned.");
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };

function answer(rendered: Rendered) {
  return {
    content: [{ type: "text" as const, text: rendered.text }],
    structuredContent: { ...rendered.structured },
  };
}

function randomHex(bytes: number): string {
  for (;;) {
    const hex = randomBytes(bytes).toString("hex");
    if (/[^0]/u.test(hex)) return hex;
  }
}

/**
 * The traceparent a tool call runs under: the caller's trace id and flags when its `_meta` holds a valid
 * traceparent, else a new trace; either way with a new span id of this server's own.
 */
function callTraceparent(meta: Readonly<Record<string, unknown>> | undefined): string {
  try {
    const [, traceId, , flags] = w3cTraceparent(meta?.traceparent, "_meta.traceparent").split("-");
    return `00-${traceId}-${randomHex(8)}-${flags}`;
  } catch (error) {
    if (!(error instanceof ContractDecodeError)) throw error;
    return `00-${randomHex(16)}-${randomHex(8)}-00`;
  }
}

/** Runs one tool call under its traceparent and names it in the result's `_meta`, errors included. */
async function traced(
  extra: { readonly _meta?: Readonly<Record<string, unknown>> | undefined },
  run: (trace: TraceOptions) => Promise<Rendered>,
) {
  const traceparent = callTraceparent(extra._meta);
  try {
    return { ...answer(await run({ traceparent })), _meta: { traceparent } };
  } catch (error) {
    // The same result McpServer makes of a thrown error, plus the trace.
    return {
      content: [
        { type: "text" as const, text: error instanceof Error ? error.message : String(error) },
      ],
      isError: true,
      _meta: { traceparent },
    };
  }
}

/** An MCP server over `games`, acting with the player's token when one is given, else each game's guest. */
export function createServer(games: Games, playerToken?: string): McpServer {
  const server = new McpServer({ name: "clockgrove-text", version: "0.0.0" });
  server.registerTool(
    "start_game",
    {
      title: "Start a game",
      description:
        "Starts a new game in the world and returns its game id, which every later call passes, with what you see.",
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (extra) => traced(extra, (trace) => games.start(playerToken, trace)),
  );
  server.registerTool(
    "act",
    {
      title: "Act",
      description: `Does one thing in the game, typed as a command. Common words: ${COMMON_WORDS}. Things are named by the ids or names the answers show. A command that is not understood costs no turn.`,
      inputSchema: {
        game_id: gameId,
        command: z.string().describe("What to do, such as `go north`."),
      },
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ game_id, command }, extra) =>
      traced(extra, (trace) => games.act(game_id, command, playerToken, trace)),
  );
  server.registerTool(
    "state",
    {
      title: "Current state",
      description:
        "Where you are, the exits, what you perceive and what you carry. Advances nothing.",
      inputSchema: { game_id: gameId },
      outputSchema,
      annotations: READ_ONLY,
    },
    async ({ game_id }, extra) =>
      traced(extra, (trace) => games.state(game_id, playerToken, trace)),
  );
  server.registerTool(
    "why",
    {
      title: "Why",
      description:
        "Why the last action was refused, by which rule, and what earned the score. Advances nothing.",
      inputSchema: { game_id: gameId },
      outputSchema,
      annotations: READ_ONLY,
    },
    async ({ game_id }, extra) => traced(extra, (trace) => games.why(game_id, playerToken, trace)),
  );
  server.registerTool(
    "recap",
    {
      title: "Recap",
      description:
        "The full picture of a game for a player who lost track: the state and the actions so far. Advances nothing.",
      inputSchema: { game_id: gameId },
      outputSchema,
      annotations: READ_ONLY,
    },
    async ({ game_id }, extra) =>
      traced(extra, (trace) => games.recap(game_id, playerToken, trace)),
  );
  return server;
}

/** The bearer token of a request's Authorization header; never anything from its URL. */
function bearer(request: IncomingMessage): string | undefined {
  const match = /^Bearer\s+(\S+)\s*$/iu.exec(request.headers.authorization ?? "");
  return match?.[1];
}

/** Serves MCP over stdio for one player: with `token` as that player, else as guests. */
export async function runStdio(options: {
  readonly origin: string;
  readonly token?: string | undefined;
}): Promise<{ close(): Promise<void> }> {
  const server = createServer(new Games(options.origin), options.token);
  await server.connect(new StdioServerTransport());
  return { close: () => server.close() };
}

/** Serves MCP over stateless streamable HTTP at `/mcp`; each request acts with its own bearer token. */
export async function startHttpServer(options: {
  readonly origin: string;
  readonly port: number;
  readonly host?: string | undefined;
}): Promise<{ readonly url: string; close(): Promise<void> }> {
  const host = options.host ?? "127.0.0.1";
  const games = new Games(options.origin);
  const http = createHttp((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path !== "/mcp") {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();
      return;
    }
    const server = createServer(games, bearer(request));
    const transport = new StreamableHTTPServerTransport({});
    response.on("close", () => {
      void transport.close();
      void server.close();
    });
    server
      .connect(transport)
      .then(() => transport.handleRequest(request, response))
      .catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
      });
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port, host, () => resolve());
  });
  const { port } = http.address() as AddressInfo;
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${port}/mcp`;
  return {
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        http.closeAllConnections();
        http.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
