// Every MCP tool call carries one trace id into the engine: the caller's from `_meta.traceparent`, or
// one the server makes. The world's request log (a proxy recording each request's traceparent and the
// world's traceresponse) shows which trace id each engine request carried and was handled under.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startHttpServer } from "../src/server.ts";
import { type LocalWorld, logRequests, type RequestLog } from "../tools/local-world.mjs";
import { callWithMeta, connectHttp, removeDirectory, temporaryDirectory, world } from "./mcp.ts";

const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
const TRACEPARENT = `00-${TRACE_ID}-b7ad6b7169203331-01`;

let stateDirectory: string | undefined;
let localWorld: LocalWorld | undefined;
let log: RequestLog | undefined;
let server: { readonly url: string; close(): Promise<void> } | undefined;
let client: Client | undefined;

beforeAll(async () => {
  stateDirectory = await temporaryDirectory("clockgrove-text-trace-");
  let ready: { origin: string };
  ({ world: localWorld, ready } = await world(stateDirectory));
  log = await logRequests(ready.origin);
  server = await startHttpServer({ origin: log.origin, port: 0, host: "127.0.0.1" });
  client = await connectHttp(server.url);
}, 30_000);

afterAll(async () => {
  await client?.close();
  await server?.close();
  await log?.close();
  await localWorld?.stop();
  await removeDirectory(stateDirectory);
});

/** Calls a tool and returns its result, its `_meta.traceparent` and the engine requests it made. */
async function traced(name: string, args: Record<string, unknown>, meta?: Record<string, unknown>) {
  const entries = (log as RequestLog).entries;
  const before = entries.length;
  const result = await callWithMeta(client as Client, name, args, meta);
  const made = entries.slice(before);
  expect(made.length).toBeGreaterThan(0);
  return { ...result, traceparent: result.meta?.traceparent, made };
}

function traceIdOf(header: string | undefined): string | undefined {
  return header?.split("-")[1];
}

test("a call with a traceparent carries its trace id into every engine request and its result", async () => {
  const started = await traced("start_game", {}, { traceparent: TRACEPARENT });
  const gameId = started.answer.structured.gameId;
  expect(typeof gameId).toBe("string");
  const moved = await traced(
    "act",
    { game_id: gameId, command: "n" },
    { traceparent: TRACEPARENT },
  );
  expect(moved.answer.structured.place.name).toBe("Boathouse");
  for (const call of [started, moved]) {
    expect(call.traceparent).toMatch(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`, "u"));
    for (const entry of call.made) {
      expect(traceIdOf(entry.traceparent)).toBe(TRACE_ID);
      expect(traceIdOf(entry.traceresponse)).toBe(TRACE_ID);
    }
  }
});

test("a call without a traceparent gets a new trace id, named in its result and every engine request", async () => {
  const started = await traced("start_game", {});
  const match = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/u.exec(String(started.traceparent));
  expect(match).not.toBeNull();
  const traceId = match?.[1];
  expect(traceId).not.toBe(TRACE_ID);
  for (const entry of started.made) {
    expect(traceIdOf(entry.traceparent)).toBe(traceId);
    expect(traceIdOf(entry.traceresponse)).toBe(traceId);
  }
});
