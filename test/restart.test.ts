// Restarts: a player's game goes on through a new MCP server, a guest's game goes on through a restarted
// world, and a guest's game ends, with a fixed answer, on an MCP server that never held its guest token.
import { afterAll, beforeAll, expect, test } from "vitest";
import { startHttpServer } from "../src/server.ts";
import type { LocalWorld, WorldReady } from "../tools/local-world.mjs";
import {
  act,
  call,
  connectHttp,
  removeDirectory,
  startGame,
  temporaryDirectory,
  world,
} from "./mcp.ts";

type Server = Awaited<ReturnType<typeof startHttpServer>>;

let stateDirectory: string | undefined;
let localWorld: LocalWorld | undefined;
let ready: WorldReady;
const servers: Server[] = [];

beforeAll(async () => {
  stateDirectory = await temporaryDirectory("clockgrove-text-restart-");
  ({ world: localWorld, ready } = await world(stateDirectory));
}, 30_000);

afterAll(async () => {
  await Promise.allSettled(servers.map((server) => server.close()));
  await localWorld?.stop();
  await removeDirectory(stateDirectory);
});

async function serve(): Promise<Server> {
  const server = await startHttpServer({ origin: ready.origin, port: 0, host: "127.0.0.1" });
  servers.push(server);
  return server;
}

test("a player's game goes on through a restarted MCP server", async () => {
  const token = ready.player.credential;
  const first = await serve();
  const before = await connectHttp(first.url, token);
  const { gameId } = await startGame(before);
  expect((await act(before, gameId, "n")).structured).toMatchObject({ outcome: "done", turn: 1 });
  await before.close();
  await first.close();
  servers.splice(servers.indexOf(first), 1);

  const second = await serve();
  const after = await connectHttp(second.url, token);
  try {
    const taken = await act(after, gameId, "take hammer");
    expect(taken.structured).toMatchObject({ outcome: "done", turn: 2 });
    const state = await call(after, "state", { game_id: gameId });
    expect(state.structured).toMatchObject({
      outcome: "done",
      turn: 2,
      place: { name: "Boathouse" },
      carrying: [{ id: "hammer", name: "Hammer" }],
    });
  } finally {
    await after.close();
  }
});

test("a guest's game goes on through a restarted world, and has ended on a new MCP server", async () => {
  const server = await serve();
  const client = await connectHttp(server.url);
  try {
    const { gameId } = await startGame(client);
    expect((await act(client, gameId, "n")).structured).toMatchObject({ outcome: "done", turn: 1 });

    const port = Number(new URL(ready.origin).port);
    await localWorld?.stop();
    ({ world: localWorld, ready } = await world(stateDirectory as string, port));

    const taken = await act(client, gameId, "take hammer");
    expect(taken.structured).toMatchObject({
      outcome: "done",
      turn: 2,
      place: { name: "Boathouse" },
      carrying: [{ id: "hammer", name: "Hammer" }],
    });

    const fresh = await connectHttp((await serve()).url);
    try {
      const sentence =
        "That guest game ended when the server restarted. Start a new game to play again.";
      const ended = await act(fresh, gameId, "s");
      expect(ended.structured).toEqual({
        outcome: "ended",
        code: "guest-game-ended",
        message: sentence,
        reason: sentence,
      });
      expect(ended.text).toContain(sentence);
      for (const tool of ["state", "recap"]) {
        expect((await call(fresh, tool, { game_id: gameId })).structured).toMatchObject({
          outcome: "ended",
          code: "guest-game-ended",
        });
      }
    } finally {
      await fresh.close();
    }
  } finally {
    await client.close();
  }
}, 40_000);
