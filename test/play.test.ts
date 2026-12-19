// Playing over streamable HTTP against a real world: the tools, a game to its goal, games side by side,
// read-only tools, refusals, and what every answer carries and leaves out.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startHttpServer } from "../src/server.ts";
import type { LocalWorld, WorldReady } from "../tools/local-world.mjs";
import {
  type Answer,
  act,
  call,
  connectHttp,
  removeDirectory,
  startGame,
  temporaryDirectory,
  world,
} from "./mcp.ts";

const LOCKED = "The toll house is locked until the ferryman returns with the key.";

let stateDirectory: string | undefined;
let localWorld: LocalWorld | undefined;
let ready: WorldReady;
let server: { readonly url: string; close(): Promise<void> } | undefined;
let client: Client | undefined;
const answers: Answer[] = [];

beforeAll(async () => {
  stateDirectory = await temporaryDirectory("clockgrove-text-play-");
  ({ world: localWorld, ready } = await world(stateDirectory));
  server = await startHttpServer({ origin: ready.origin, port: 0, host: "127.0.0.1" });
  client = await connectHttp(server.url);
}, 30_000);

afterAll(async () => {
  await client?.close();
  await server?.close();
  await localWorld?.stop();
  await removeDirectory(stateDirectory);
});

/** Every answer the tests get, kept for the checks on what all answers carry. */
async function kept(answer: Promise<Answer>): Promise<Answer> {
  const got = await answer;
  answers.push(got);
  return got;
}

const mcp = () => client as Client;
const start = async () => {
  const started = await startGame(mcp());
  answers.push(started.answer);
  return started;
};
const play = (gameId: string, command: string) => kept(act(mcp(), gameId, command));
const read = (tool: string, gameId: string) => kept(call(mcp(), tool, { game_id: gameId }));

/** The facts of an answer that a read-only tool must leave as they were. */
function facts(answer: Answer) {
  const { turn, score, status, place, exits, things, carrying } = answer.structured;
  return { turn, score, status, place, exits, things, carrying };
}

test("act takes a game id and a command and names the common command words", async () => {
  const { tools: listed } = await mcp().listTools();
  // The play view's app-only tools are hidden from the model (test/view.test.ts covers them).
  const tools = listed.filter((tool) =>
    ((tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility ?? ["model"]).includes(
      "model",
    ),
  );
  expect(tools.map((tool) => tool.name).sort()).toEqual([
    "act",
    "recap",
    "start_game",
    "state",
    "why",
  ]);
  const tool = tools.find((candidate) => candidate.name === "act");
  expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual(["command", "game_id"]);
  expect(tool?.inputSchema.required?.slice().sort()).toEqual(["command", "game_id"]);
  for (const word of [
    "look",
    "go",
    "take",
    "drop",
    "put",
    "use",
    "light",
    "put out",
    "listen",
    "touch",
    "inventory",
    "why",
  ]) {
    expect(tool?.description).toContain(word);
  }
});

test("a scripted client plays from a new game to the goal: the hammer struck on the bell in the Bell loft", async () => {
  const { gameId, answer } = await start();
  expect(answer.structured).toMatchObject({ outcome: "done", turn: 0, status: "playing" });
  expect(answer.structured.place.name).toBe("Jetty");
  expect((await play(gameId, "n")).structured.place.name).toBe("Boathouse");
  expect((await play(gameId, "take hammer")).structured.carrying).toEqual([
    { id: "hammer", name: "Hammer" },
  ]);
  expect((await play(gameId, "u")).structured.place.name).toBe("Bell loft");
  const won = await play(gameId, "use hammer on bell to strike");
  expect(won.structured).toMatchObject({
    outcome: "ended",
    code: "won",
    status: "won",
    turn: 4,
    place: { name: "Bell loft" },
    carrying: [{ id: "hammer", name: "Hammer" }],
  });
});

test("a command not understood costs no turn and says which words it recognised", async () => {
  const { gameId } = await start();
  await play(gameId, "n");
  const before = await read("state", gameId);
  const dance = await play(gameId, "dance wildly");
  expect(dance.structured).toMatchObject({
    outcome: "not-understood",
    recognised: [],
    message: `I didn't understand "dance wildly"; I recognised: nothing.`,
  });
  const towards = await play(gameId, "dance north");
  expect(towards.structured).toMatchObject({
    outcome: "not-understood",
    recognised: ["north"],
    message: `I didn't understand "dance north"; I recognised: north.`,
  });
  expect(towards.text).toContain("I recognised: north.");
  const after = await read("state", gameId);
  expect(after.structured.turn).toBe(1);
  expect(facts(after)).toEqual(facts(before));
});

test("two games on one server play independently", async () => {
  const a = await start();
  const b = await start();
  expect(a.gameId).not.toBe(b.gameId);
  await play(a.gameId, "n");
  expect((await play(a.gameId, "take hammer")).structured.carrying).toEqual([
    { id: "hammer", name: "Hammer" },
  ]);
  const boathouse = await play(b.gameId, "n");
  expect(boathouse.structured.place.name).toBe("Boathouse");
  expect(boathouse.structured.things.map((thing: { id: string }) => thing.id)).toEqual(["hammer"]);
  expect(boathouse.structured.carrying).toEqual([]);
  expect((await read("state", b.gameId)).structured.carrying).toEqual([]);
  expect((await read("state", a.gameId)).structured.carrying).toEqual([
    { id: "hammer", name: "Hammer" },
  ]);
});

test("state, why and recap advance nothing, and recap lists the actions so far", async () => {
  const { gameId } = await start();
  await play(gameId, "n");
  await play(gameId, "take hammer");
  await play(gameId, "s");
  const refused = await play(gameId, "e");
  expect(refused.structured.turn).toBe(3);
  for (const tool of ["state", "why", "recap"]) {
    const first = await read(tool, gameId);
    const second = await read(tool, gameId);
    expect(second.structured).toEqual(first.structured);
    expect(facts(first)).toEqual(facts(refused));
  }
  const why = await read("why", gameId);
  expect(why.structured.why).toEqual({
    refusal: { code: "blocked", reason: LOCKED, rule: "Destination entry policy" },
    score: 0,
    points: [],
  });
  const recap = await read("recap", gameId);
  expect(recap.structured.recap).toEqual({
    actions: ["go north", "take hammer", "go south"],
    omitted: 0,
  });
  expect(recap.text).toContain("Your actions so far: go north; take hammer; go south.");
  expect((await read("state", gameId)).structured.turn).toBe(3);
});

describe("refusals", () => {
  test("a move east is refused as blocked with the world's sentence", async () => {
    const { gameId } = await start();
    const refused = await play(gameId, "e");
    expect(refused.structured).toMatchObject({
      outcome: "impossible",
      code: "blocked",
      message: LOCKED,
      reason: LOCKED,
      turn: 0,
    });
    expect(refused.text).toContain(LOCKED);
    expect(refused.text).toContain("Outcome: impossible (blocked).");
  });

  test("taking a thing that is not here is refused as not-here", async () => {
    const { gameId } = await start();
    const refused = await play(gameId, "take hammer");
    expect(refused.structured).toMatchObject({ outcome: "impossible", code: "not-here", turn: 0 });
    expect(refused.structured.reason).toBe("That object is unavailable here.");
    expect(refused.structured.message).toBe(refused.structured.reason);
    expect(refused.text).toContain("Outcome: impossible (not-here).");
  });
});

test("every answer fits 400 tokens, carries its facts in text and structure, and shows no engine id", () => {
  expect(answers.length).toBeGreaterThan(30);
  const hidden = [
    "landing.",
    ready.player.principalId,
    ready.owner.principalId,
    ready.scope.worldId,
    ready.scope.spaceId,
    ...ready.spaces,
  ];
  for (const { text, structured } of answers) {
    expect(text.length).toBeLessThanOrEqual(1200);
    const json = JSON.stringify(structured);
    for (const id of hidden) {
      expect(text).not.toContain(id);
      expect(json).not.toContain(id);
    }
    expect(text).toContain(`Outcome: ${structured.outcome}`);
    expect(text).toContain(structured.message);
    expect(text).toContain(`Place: ${structured.place.name}`);
    for (const exit of structured.exits) expect(text).toContain(`${exit.name} (${exit.leadsTo})`);
    for (const thing of structured.things) {
      expect(thing.id).toMatch(/^[a-z0-9-]+$/u);
      expect(text).toContain(thing.id);
    }
    for (const carried of structured.carrying) {
      expect(carried.id).toMatch(/^[a-z0-9-]+$/u);
      expect(text).toContain(carried.id);
    }
    expect(text).toContain(structured.carrying.length === 0 ? "You carry nothing." : "You carry: ");
    expect(text).toContain(`Turn ${structured.turn}, score ${structured.score}`);
  }
});
