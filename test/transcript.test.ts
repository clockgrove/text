// A whole game played over stdio, rendered as a transcript and compared with a saved golden; the same
// script in a second game renders the same text. Run with UPDATE_GOLDEN=1 to write the golden again.
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { LocalWorld, WorldReady } from "../tools/local-world.mjs";
import {
  act,
  call,
  connectStdio,
  ROOT,
  removeDirectory,
  startGame,
  temporaryDirectory,
  world,
} from "./mcp.ts";

const GOLDEN = path.join(ROOT, "test/golden/transcript.txt");

/** Each step: the command typed through `act` (or a tool's name in brackets), and its outcome and code. */
const SCRIPT: readonly (readonly [string, string, string?])[] = [
  ["look", "done"],
  ["e", "impossible", "blocked"],
  ["why", "done"],
  ["n", "done"],
  ["x hammer", "done"],
  ["take hammer", "done"],
  ["i", "done"],
  ["s", "done"],
  ["drop hammer", "done"],
  ["look", "done"],
  ["take hammer", "done"],
  ["n", "done"],
  ["u", "done"],
  ["xyzzy", "not-understood"],
  ["use hammer on bell", "needs-clarification"],
  ["use hammer on bell to strike", "ended", "won"],
  ["[state]", "done"],
  ["[recap]", "done"],
];

let stateDirectory: string | undefined;
let cwd: string | undefined;
let localWorld: LocalWorld | undefined;
let ready: WorldReady;
let client: Client | undefined;

beforeAll(async () => {
  stateDirectory = await temporaryDirectory("clockgrove-text-transcript-state-");
  cwd = await temporaryDirectory("clockgrove-text-transcript-cwd-");
  ({ world: localWorld, ready } = await world(stateDirectory));
  client = await connectStdio(ready.origin, cwd);
}, 30_000);

afterAll(async () => {
  await client?.close();
  await localWorld?.stop();
  await removeDirectory(stateDirectory);
  await removeDirectory(cwd);
});

async function play(): Promise<string> {
  const mcp = client as Client;
  const { gameId, answer } = await startGame(mcp);
  expect(answer.structured.outcome).toBe("done");
  let transcript = `> start_game\n${answer.text}\n\n`;
  for (const [command, outcome, code] of SCRIPT) {
    const tool = /^\[(\w+)\]$/u.exec(command)?.[1];
    const step =
      tool === undefined
        ? await act(mcp, gameId, command)
        : await call(mcp, tool, { game_id: gameId });
    expect([command, step.structured.outcome, step.structured.code]).toEqual([
      command,
      outcome,
      code,
    ]);
    expect(step.text.length).toBeLessThanOrEqual(1200);
    transcript += `> ${command}\n${step.text}\n\n`;
  }
  return transcript.replaceAll(gameId, "<game-id>");
}

test("a scripted game over stdio renders the saved transcript, the same every time, and writes no file", async () => {
  const first = await play();
  if (process.env.UPDATE_GOLDEN === "1") await writeFile(GOLDEN, first);
  expect(first).toBe(await readFile(GOLDEN, "utf8"));
  expect(first).not.toContain("landing.");
  expect(first).not.toContain(ready.player.principalId);

  const second = await play();
  expect(second).toBe(first);

  expect(await readdir(cwd as string)).toEqual([]);
}, 40_000);
