// The play view against a real world: one built page delivered as the MCP App resource and at `/`, its
// app-only tools playing as the model's tools do, the player's token kept out of URLs and storage, and
// `pnpm dev` serving a page and an MCP server a client plays through with the token it prints.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { WorldClient } from "@clockgrove/client";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startHttpServer } from "../src/server.ts";
import type { LocalWorld, WorldReady } from "../tools/local-world.mjs";
import {
  type Answer,
  act,
  call,
  connectHttp,
  ROOT,
  removeDirectory,
  startGame,
  temporaryDirectory,
  world,
} from "./mcp.ts";

const VIEW_URI = "ui://clockgrove/play.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";
const APP_TOOLS = ["view_act", "view_session", "view_state", "view_ticket"];

let stateDirectory: string | undefined;
let devStateDirectory: string | undefined;
let localWorld: LocalWorld | undefined;
let ready: WorldReady;
let server: { readonly url: string; close(): Promise<void> } | undefined;
let guest: Client | undefined;
let player: Client | undefined;
let dev: { readonly child: ChildProcess; readonly lines: Promise<string[]> } | undefined;

/** `node tools/dev.mjs` on its own state directory, and its first two stdout lines. */
function startDev(xdgStateHome: string) {
  const child = spawn(process.execPath, [path.join(ROOT, "tools/dev.mjs"), "--port", "0"], {
    cwd: ROOT,
    env: { ...process.env, XDG_STATE_HOME: xdgStateHome },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines = new Promise<string[]>((resolve, reject) => {
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      out += chunk;
      const got = out.split("\n");
      if (got.length > 2) resolve(got.slice(0, 2));
    });
    child.once("exit", (code, signal) => reject(new Error(`pnpm dev exited (${code ?? signal})`)));
  });
  // A dev process that fails before the test awaits its lines must not be an unhandled rejection.
  lines.catch(() => undefined);
  return { child, lines };
}

beforeAll(async () => {
  stateDirectory = await temporaryDirectory("clockgrove-text-view-");
  devStateDirectory = await temporaryDirectory("clockgrove-text-view-dev-");
  dev = startDev(devStateDirectory);
  ({ world: localWorld, ready } = await world(stateDirectory));
  server = await startHttpServer({ origin: ready.origin, port: 0, host: "127.0.0.1" });
  guest = await connectHttp(server.url);
  player = await connectHttp(server.url, ready.player.credential);
}, 40_000);

afterAll(async () => {
  if (dev?.child.exitCode === null) dev.child.kill("SIGTERM");
  await guest?.close();
  await player?.close();
  await server?.close();
  await localWorld?.stop();
  await removeDirectory(stateDirectory);
  await removeDirectory(devStateDirectory);
});

const page = () => new URL("/", (server as { url: string }).url);

/** `pnpm test` may run before `pnpm build`; once the view is built, the page served must be it. */
function expectBuiltView(html: string): void {
  if (existsSync(path.join(ROOT, "dist/view/index.html")))
    expect(html).toContain('id="transcript"');
}

test("the view is one page: the App resource start_game links to is byte for byte what / serves", async () => {
  const mcp = guest as Client;
  const { resources } = await mcp.listResources();
  expect(resources.find((resource) => resource.uri === VIEW_URI)?.mimeType).toBe(APP_MIME_TYPE);
  const { contents } = await mcp.readResource({ uri: VIEW_URI });
  expect(contents).toHaveLength(1);
  expect(contents[0]).toMatchObject({ uri: VIEW_URI, mimeType: APP_MIME_TYPE });
  const served = await fetch(page());
  expect(served.status).toBe(200);
  expect(served.headers.get("content-type")).toMatch(/^text\/html/u);
  const html = (contents[0] as { text: string }).text;
  expect(Buffer.from(await served.arrayBuffer())).toEqual(Buffer.from(html, "utf8"));
  expectBuiltView(html);
  const { tools } = await mcp.listTools();
  const start = tools.find((tool) => tool.name === "start_game");
  expect(start?._meta?.ui).toMatchObject({ resourceUri: VIEW_URI });
});

describe("app-only tools", () => {
  test("only the view's tools are hidden from the model", async () => {
    const { tools } = await (guest as Client).listTools();
    const visibility = (name: string) =>
      (tools.find((tool) => tool.name === name)?._meta?.ui as { visibility?: string[] } | undefined)
        ?.visibility;
    for (const name of APP_TOOLS) expect(visibility(name)).toEqual(["app"]);
    for (const name of ["start_game", "act", "state", "why", "recap"]) {
      expect(visibility(name) ?? ["model"]).toContain("model");
    }
  });

  test("a session played with view_act answers as the same session played with act", async () => {
    const mcp = guest as Client;
    const script = ["look", "e", "n", "take hammer", "u", "xyzzy", "use hammer on bell to strike"];
    const withoutId = ({ structured: { gameId: _, ...rest } }: Answer) => rest;
    const model = await startGame(mcp);
    const view = await startGame(mcp);
    expect(view.gameId).not.toBe(model.gameId);
    expect(withoutId(view.answer)).toEqual(withoutId(model.answer));
    for (const command of script) {
      const byModel = await act(mcp, model.gameId, command);
      const byView = await call(mcp, "view_act", { game_id: view.gameId, command });
      expect(withoutId(byView)).toEqual(withoutId(byModel));
    }
    const state = await call(mcp, "view_state", { game_id: view.gameId });
    expect(state.structured).toMatchObject({ status: "won", place: { name: "Bell loft" } });
  });
});

describe("the player's token", () => {
  test("view_session tells the view where the world is and the player's place in it, never the token", async () => {
    const credential = () => Promise.resolve(ready.player.credential);
    const directory = await new WorldClient(ready.origin).readDirectory(
      credential,
      AbortSignal.timeout(10_000),
    );
    expect(directory.entries.length).toBeGreaterThan(0);
    const own = await call(player as Client, "view_session");
    expect(own.structured).toEqual({
      origin: new URL(ready.origin).origin,
      player: true,
      scope: directory.entries[0],
    });
    expect(JSON.stringify(own)).not.toContain(ready.player.credential);
    expect((await call(guest as Client, "view_session")).structured).toEqual({
      origin: new URL(ready.origin).origin,
      player: false,
      scope: null,
    });
  });

  test("view_ticket hands the view a ticket the world issued for the player, and a guest none", async () => {
    const { scope } = (await call(player as Client, "view_session")).structured as unknown as {
      scope: { tenantId: string; worldId: string; timelineId: string; spaceId: string };
    };
    const ids = {
      tenantId: scope.tenantId,
      worldId: scope.worldId,
      timelineId: scope.timelineId,
      spaceId: scope.spaceId,
    };
    const own = await call(player as Client, "view_ticket", ids);
    expect(own.structured).toMatchObject({ status: 200, answer: { ticket: expect.any(String) } });
    expect(JSON.stringify(own)).not.toContain(ready.player.credential);
    expect((await call(guest as Client, "view_ticket", ids)).structured).toEqual({
      status: 401,
      answer: null,
    });
  });

  test("the server relays no request to the world, whatever host its target names", async () => {
    const status = (target: string) =>
      new Promise<number>((resolve, reject) => {
        const url = new URL((server as { url: string }).url);
        const outgoing = httpRequest(
          {
            host: url.hostname,
            port: url.port,
            path: target,
            method: "POST",
            headers: { authorization: `Bearer ${ready.player.credential}` },
          },
          (answer) => {
            answer.resume();
            resolve(answer.statusCode ?? 0);
          },
        );
        outgoing.on("error", reject);
        outgoing.end("{}");
      });
    for (const route of [
      "/v1/runtime/world-directory",
      "/v1/connection-tickets",
      "/v1/projection",
    ]) {
      expect(await status(route), route).toBe(404);
      expect(await status(`//127.0.0.1:1${route}`), route).toBe(404);
      expect(await status(`http://127.0.0.1:1${route}`), route).toBe(404);
    }
  });

  test("the page neither echoes a token from its URL nor lets it be cached or sent on", async () => {
    const url = page();
    url.searchParams.set("token", ready.player.credential);
    const served = await fetch(url);
    expect(served.status).toBe(200);
    expect(served.headers.get("cache-control")).toBe("no-store");
    expect(served.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await served.text()).not.toContain(ready.player.credential);
  });

  test("the view's source keeps no credential in storage and builds no URL with a token", async () => {
    const directory = path.join(ROOT, "src/view");
    const files = (await readdir(directory, { recursive: true })).filter((file) =>
      /\.(ts|html)$/u.test(file),
    );
    expect(files).toContain("index.html");
    for (const file of files) {
      const source = await readFile(path.join(directory, file), "utf8");
      expect(source, file).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/u);
      expect(source, file).not.toMatch(
        /[?&]token=|searchParams\.(set|append)\([^)]*token|new URL\([^)]*token/iu,
      );
    }
  });
});

test("pnpm dev prints a page and a token an MCP client at that page's /mcp plays with, and stops cleanly", async () => {
  const running = dev as NonNullable<typeof dev>;
  const [pageLine, tokenLine] = await running.lines;
  const pageUrl = /^page: (http:\/\/\S+\/)$/u.exec(pageLine ?? "")?.[1];
  const token = /^token: (\S+)$/u.exec(tokenLine ?? "")?.[1];
  expect(pageUrl).toBeDefined();
  expect(token).toBeDefined();
  const served = await fetch(pageUrl as string);
  expect(served.status).toBe(200);
  expect(served.headers.get("content-type")).toMatch(/^text\/html/u);
  const html = await served.text();
  expect(html).toMatch(/<html|<!doctype html/iu);
  expectBuiltView(html);
  const mcp = await connectHttp(new URL("/mcp", pageUrl).href, token);
  try {
    const { gameId, answer } = await startGame(mcp);
    expect(answer.structured).toMatchObject({ outcome: "done", turn: 0, place: { name: "Jetty" } });
    expect((await act(mcp, gameId, "n")).structured).toMatchObject({
      outcome: "done",
      turn: 1,
      place: { name: "Boathouse" },
    });
  } finally {
    await mcp.close();
  }
  const exited = new Promise<number | null>((resolve) => running.child.once("exit", resolve));
  running.child.kill("SIGTERM");
  expect(await exited).toBe(0);
}, 30_000);
