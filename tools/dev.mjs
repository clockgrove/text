// pnpm dev [--port <port>]: a local world of the test pack and the MCP server with its page in front
// of it, on loopback. Prints the page's URL and the world's local player token, one line each; the
// port is --port, else PORT, else a free one. Stops both on SIGINT or SIGTERM.
import { parseArgs } from "node:util";
import { startHttpServer } from "../src/server.ts";
import { startWorld } from "./local-world.mjs";

const { values } = parseArgs({ options: { port: { type: "string" } } });
const port = Number(values.port ?? process.env.PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  process.stderr.write("usage: pnpm dev [--port <port>]\n");
  process.exit(2);
}

const world = startWorld();
let server;
let stopping = false;

async function stop(code) {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled([server?.close(), world.stop()]);
  process.exit(code);
}

process.once("SIGINT", () => void stop(0));
process.once("SIGTERM", () => void stop(0));
world.exited.then((how) => {
  if (stopping) return;
  process.stderr.write(`the world stopped (${how})\n`);
  void stop(1);
});

try {
  const ready = await world.ready;
  server = await startHttpServer({ origin: ready.origin, port });
  process.stdout.write(
    `page: ${new URL("/", server.url).href}\ntoken: ${ready.player.credential}\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  await stop(1);
}
