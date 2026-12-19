// Shared helpers for the MCP tests: a world on a private state directory, and the official MCP SDK
// client over streamable HTTP or stdio, calling a tool and returning its text and structured content.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type LocalWorld, startWorld, type WorldReady } from "../tools/local-world.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..");

/** What a tool answered: its one text block and its structured content. */
export interface Answer {
  readonly text: string;
  // biome-ignore lint/suspicious/noExplicitAny: structured content is checked by exact values in each test.
  readonly structured: Record<string, any>;
}

export function temporaryDirectory(prefix: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), prefix));
}

export async function removeDirectory(directory: string | undefined): Promise<void> {
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
}

/** A world of the test pack on `stateDirectory`, waited for until it is ready. */
export async function world(
  stateDirectory: string,
  port = 0,
): Promise<{ world: LocalWorld; ready: WorldReady }> {
  const started = startWorld({ stateDirectory, port });
  try {
    return { world: started, ready: await started.ready };
  } catch (error) {
    await started.stop();
    throw error;
  }
}

/** An MCP client of the HTTP server at `url`, sending `token` as a bearer when given. */
export async function connectHttp(url: string, token?: string): Promise<Client> {
  const client = new Client({ name: "clockgrove-text-test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(url),
      token === undefined ? {} : { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
    ),
  );
  return client;
}

/** An MCP client of `node src/cli.ts --origin <origin>` over stdio, run in `cwd` with HOME there too. */
export async function connectStdio(origin: string, cwd: string): Promise<Client> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "CLOCKGROVE_TOKEN") env[key] = value;
  }
  env.HOME = cwd;
  const client = new Client({ name: "clockgrove-text-test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(ROOT, "src/cli.ts"), "--origin", origin],
      cwd,
      env,
      stderr: "inherit",
    }),
  );
  return client;
}

/** Calls tool `name` and returns its answer; fails on a protocol error or a text block missing. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Answer> {
  return answerOf(name, await client.callTool({ name, arguments: args }));
}

function answerOf(name: string, result: Awaited<ReturnType<Client["callTool"]>>): Answer {
  const content = result.content as { type: string; text?: string }[];
  if (result.isError === true || content.length !== 1 || content[0]?.type !== "text") {
    throw new Error(`${name} did not answer one text block: ${JSON.stringify(result)}`);
  }
  return {
    text: content[0].text as string,
    structured: (result.structuredContent ?? {}) as Answer["structured"],
  };
}

/** Calls tool `name` with `_meta` when given, and returns its answer with the result's `_meta`. */
export async function callWithMeta(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
  meta?: Record<string, unknown>,
): Promise<{ answer: Answer; meta: Record<string, unknown> | undefined }> {
  const result = await client.callTool({
    name,
    arguments: args,
    ...(meta === undefined ? {} : { _meta: meta }),
  });
  return { answer: answerOf(name, result), meta: result._meta };
}

/** Plays `command` in `gameId` through the `act` tool. */
export function act(client: Client, gameId: string, command: string): Promise<Answer> {
  return call(client, "act", { game_id: gameId, command });
}

/** Starts a game and returns its id with the answer. */
export async function startGame(client: Client): Promise<{ gameId: string; answer: Answer }> {
  const answer = await call(client, "start_game");
  const gameId = answer.structured.gameId;
  if (typeof gameId !== "string") throw new Error(`start_game gave no game id: ${answer.text}`);
  return { gameId, answer };
}
