// The MCP server: one action tool and three read-only tools over a shared set of games, the play view as an
// MCP App with its app-only tools, served over stdio or stateless streamable HTTP beside the standalone page.
import { readFileSync } from "node:fs";
import {
  createServer as createHttp,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { COMMON_WORDS } from "./commands.ts";
import { Games } from "./games.ts";
import type { Rendered } from "./render.ts";
import { pageCsp, VIEW_URI, viewHtml, worldConnectOrigins } from "./view-resource.ts";

declare global {
  // The MCP SDK's types name the DOM's HeadersInit, which this Node-only build's libraries leave out.
  type HeadersInit = Headers | Record<string, string> | [string, string][];
}

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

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
  exits: z.array(z.object({ name: z.string(), leadsTo: z.string() })).optional(),
  things: z.array(thing.extend({ description: z.string() })).optional(),
  carrying: z.array(thing).optional(),
  since: z
    .object({ sounds: z.array(z.string()), changes: z.array(z.string()), found: z.array(thing) })
    .optional(),
  why: z
    .object({
      refusal: z.object({ code: z.string(), reason: z.string(), rule: z.string() }).nullable(),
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

const APP_ONLY = { ui: { visibility: ["app" as const] } };

/**
 * An MCP server over `games`, acting with the player's token when one is given, else each game's guest.
 * `internal.viewOrigin` is where the view reaches the world: this server's own origin when it proxies the
 * world's live routes over HTTP, else the world's.
 */
export function createServer(
  games: Games,
  playerToken?: string,
  internal: { readonly viewOrigin?: string } = {},
): McpServer {
  const server = new McpServer({ name: "clockgrove-mcp", version });
  const viewOrigin = internal.viewOrigin ?? games.origin;
  const csp = { connectDomains: worldConnectOrigins(viewOrigin) };
  registerAppResource(
    server,
    "Clockgrove play view",
    VIEW_URI,
    { description: "Plays a game in a live view of the world.", _meta: { ui: { csp } } },
    async () => ({
      contents: [
        {
          uri: VIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: await viewHtml(),
          _meta: { ui: { csp } },
        },
      ],
    }),
  );
  registerAppTool(
    server,
    "start_game",
    {
      title: "Start a game",
      description:
        "Starts a new game in the world and returns its game id, which every later call passes, with what you see.",
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: { ui: { resourceUri: VIEW_URI } },
    },
    async () => answer(await games.start(playerToken)),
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
    async ({ game_id, command }) => answer(await games.act(game_id, command, playerToken)),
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
    async ({ game_id }) => answer(await games.state(game_id, playerToken)),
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
    async ({ game_id }) => answer(await games.why(game_id, playerToken)),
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
    async ({ game_id }) => answer(await games.recap(game_id, playerToken)),
  );
  registerAppTool(
    server,
    "view_session",
    {
      title: "Play view session",
      description: "The world's origin and the credential the play view signs in with.",
      outputSchema: { origin: z.string(), token: z.string().nullable() },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: APP_ONLY,
    },
    () => ({
      content: [{ type: "text" as const, text: "Session for the play view." }],
      structuredContent: { origin: viewOrigin, token: playerToken ?? null },
    }),
  );
  registerAppTool(
    server,
    "view_act",
    {
      title: "Act from the play view",
      description: "Does one thing in the game, typed as a command in the play view.",
      inputSchema: {
        game_id: gameId,
        command: z.string().describe("What to do, such as `go north`."),
      },
      outputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: APP_ONLY,
    },
    async ({ game_id, command }) => answer(await games.act(game_id, command, playerToken)),
  );
  registerAppTool(
    server,
    "view_state",
    {
      title: "Play view state",
      description: "The current state for the play view. Advances nothing.",
      inputSchema: { game_id: gameId },
      outputSchema,
      annotations: READ_ONLY,
      _meta: APP_ONLY,
    },
    async ({ game_id }) => answer(await games.state(game_id, playerToken)),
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

/**
 * The world's routes the view's live connection uses (@clockgrove/client's readDirectory, connectionTicket
 * and sceneSocket). The world sends no CORS headers, so this server relays them for the page and the app.
 */
const PROXIED = new Set([
  "/v1/runtime/world-directory",
  "/v1/connection-tickets",
  "/v1/projection",
]);
const CORS = { "access-control-allow-origin": "*" };
const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

function forwarded(
  headers: IncomingHttpHeaders,
  keep: readonly string[] = [],
): IncomingHttpHeaders {
  const out: IncomingHttpHeaders = { ...headers };
  delete out.host;
  for (const name of HOP_BY_HOP) if (!keep.includes(name)) delete out[name];
  return out;
}

function upstreamRequest(target: URL) {
  return target.protocol === "https:" ? httpsRequest : httpRequest;
}

function proxyHttp(request: IncomingMessage, response: ServerResponse, world: string): void {
  if (request.method === "OPTIONS") {
    response
      .writeHead(204, {
        ...CORS,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers":
          request.headers["access-control-request-headers"] ?? "authorization, content-type",
        "access-control-max-age": "600",
      })
      .end();
    return;
  }
  const target = new URL(request.url ?? "/", world);
  const outgoing = upstreamRequest(target)(
    target,
    { method: request.method, headers: forwarded(request.headers) },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, { ...forwarded(answer.headers), ...CORS });
      answer.pipe(response);
    },
  );
  outgoing.on("error", () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502, CORS).end();
  });
  response.on("close", () => {
    if (!response.writableFinished) outgoing.destroy();
  });
  request.pipe(outgoing);
}

function head(status: string, rawHeaders: readonly string[]): string {
  const lines = [`HTTP/1.1 ${status}`];
  for (let index = 0; index + 1 < rawHeaders.length; index += 2)
    lines.push(`${rawHeaders[index]}: ${rawHeaders[index + 1]}`);
  return `${lines.join("\r\n")}\r\n\r\n`;
}

/** Relays a WebSocket upgrade, its Sec-WebSocket-Protocol (the ticket) included, and then its bytes. */
function proxyUpgrade(
  request: IncomingMessage,
  socket: Socket,
  early: Buffer,
  world: string,
  open: Set<Socket>,
): void {
  const target = new URL(request.url ?? "/", world);
  const outgoing = upstreamRequest(target)(target, {
    method: "GET",
    headers: forwarded(request.headers, ["connection", "upgrade"]),
  });
  socket.on("error", () => outgoing.destroy());
  outgoing.on("upgrade", (answer, upstream: Socket, upstreamEarly) => {
    open.add(socket);
    open.add(upstream);
    const done = () => {
      open.delete(socket);
      open.delete(upstream);
      socket.destroy();
      upstream.destroy();
    };
    socket.on("close", done);
    upstream.on("close", done);
    upstream.on("error", done);
    socket.write(head("101 Switching Protocols", answer.rawHeaders));
    if (upstreamEarly.length) socket.write(upstreamEarly);
    if (early.length) upstream.write(early);
    upstream.pipe(socket).pipe(upstream);
  });
  outgoing.on("response", (answer) => {
    socket.write(head(`${answer.statusCode} ${answer.statusMessage}`, answer.rawHeaders));
    answer.pipe(socket);
  });
  outgoing.on("error", () => socket.destroy());
  outgoing.end();
}

/**
 * Serves MCP over stateless streamable HTTP at `/mcp`, each request acting with its own bearer token, the
 * standalone play page at `/`, and the world's live routes the view uses (`PROXIED`).
 */
export async function startHttpServer(options: {
  readonly origin: string;
  readonly port: number;
  readonly host?: string | undefined;
}): Promise<{ readonly url: string; close(): Promise<void> }> {
  const host = options.host ?? "127.0.0.1";
  const games = new Games(options.origin);
  const upgraded = new Set<Socket>();
  let self = "";
  const http = createHttp((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (PROXIED.has(path)) {
      proxyHttp(request, response, options.origin);
      return;
    }
    if (path === "/" && (request.method === "GET" || request.method === "HEAD")) {
      void viewHtml().then((html) => {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "content-security-policy": pageCsp(self),
        });
        response.end(request.method === "HEAD" ? undefined : html);
      });
      return;
    }
    if (path !== "/mcp") {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();
      return;
    }
    const server = createServer(games, bearer(request), { viewOrigin: self });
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
  http.on("upgrade", (request, socket: Socket, early: Buffer) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/v1/projection") proxyUpgrade(request, socket, early, options.origin, upgraded);
    else socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port, host, () => resolve());
  });
  const { port } = http.address() as AddressInfo;
  self = `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
  const url = `${self}/mcp`;
  return {
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        http.closeAllConnections();
        for (const socket of upgraded) socket.destroy();
        http.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
