// The journeys' world: a local world of the test pack and the MCP server with its page in front of it, as
// `pnpm dev` runs them. Prints one JSON line with the page, the world and the credentials of its ready line
// to the journeys' global setup, which reads it from the pipe; stops both on SIGTERM.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startHttpServer } from "../src/server.ts";
import { startWorld } from "../tools/local-world.mjs";

const stateDirectory = await mkdtemp(path.join(tmpdir(), "clockgrove-journeys-"));
const world = startWorld({ stateDirectory });
let server;
let stopping = false;

async function stop(code) {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled([server?.close(), world.stop()]);
  await rm(stateDirectory, { recursive: true, force: true });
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
  server = await startHttpServer({ origin: ready.origin, port: 0 });
  process.stdout.write(
    `${JSON.stringify({
      page: new URL("/", server.url).href,
      mcp: server.url,
      origin: ready.origin,
      scope: ready.scope,
      player: ready.player.credential,
      owner: ready.owner.credential,
    })}\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  await stop(1);
}
