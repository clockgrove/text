// The published package: the release dry run shows the staged package's name, version and files, publint
// passes on it, and once installed from its tarball outside the workspace every command it declares
// prints its help and `npx @clockgrove/mcp` serves MCP against a local world.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { LocalWorld, WorldReady } from "../tools/local-world.mjs";
import { ROOT, removeDirectory, startGame, temporaryDirectory, world } from "./mcp.ts";

const { version } = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")) as {
  version: string;
};

let stageDirectory: string | undefined;
let installDirectory: string | undefined;
let stateDirectory: string | undefined;
let localWorld: LocalWorld | undefined;
let ready: WorldReady;
let client: Client | undefined;
let dryRun = "";
let tarball = "";

function run(command: string, args: string[], cwd: string) {
  return spawnSync(command, args, { cwd, encoding: "utf8" });
}

beforeAll(async () => {
  stageDirectory = await temporaryDirectory("clockgrove-mcp-stage-");
  const released = run(
    process.execPath,
    [path.join(ROOT, "tools/release.mjs"), "dry-run", stageDirectory],
    ROOT,
  );
  dryRun = `${released.stdout}${released.stderr}`;
  process.stdout.write(dryRun);
  expect(released.status).toBe(0);
  tarball = path.join(stageDirectory, `clockgrove-mcp-${version}.tgz`);

  installDirectory = await temporaryDirectory("clockgrove-mcp-install-");
  const installed = run(
    "npm",
    ["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball],
    installDirectory,
  );
  expect(installed.status, `${installed.stdout}${installed.stderr}`).toBe(0);

  stateDirectory = await temporaryDirectory("clockgrove-mcp-package-world-");
  ({ world: localWorld, ready } = await world(stateDirectory));
}, 50_000);

afterAll(async () => {
  await client?.close();
  await localWorld?.stop();
  await Promise.all([stageDirectory, installDirectory, stateDirectory].map(removeDirectory));
});

test("the dry run shows the staged package's name, version and file list", () => {
  const files = run("tar", ["-tzf", tarball], ROOT)
    .stdout.split("\n")
    .filter(Boolean)
    .map((entry) => entry.replace(/^package\//u, ""));
  expect(files).toContain("dist/cli.js");
  expect(files).toContain("dist/view/index.html");
  for (const file of files) {
    expect(file).toMatch(
      /^(?:dist\/[\w./-]+(?:\.js|\.d\.ts)|dist\/view\/index\.html|LICENSE|README\.md|package\.json)$/u,
    );
    expect(dryRun).toContain(file);
  }
  expect(dryRun).toContain("@clockgrove/mcp");
  expect(dryRun).toContain(version);
});

test("publint passes on the staged package", () => {
  // publint runs through npx at an exact version because pnpm cannot update the lockfile here.
  const linted = run("npx", ["--yes", "publint@0.3.25", "run", "--strict", tarball], ROOT);
  expect(linted.status, `${linted.stdout}${linted.stderr}`).toBe(0);
}, 30_000);

test("every command the installed package declares prints its help", async () => {
  const directory = installDirectory as string;
  const manifest = JSON.parse(
    await readFile(path.join(directory, "node_modules/@clockgrove/mcp/package.json"), "utf8"),
  ) as { bin: Record<string, string> };
  const bins = Object.keys(manifest.bin);
  expect(bins).toEqual(["clockgrove-mcp"]);
  for (const bin of bins) {
    const help = run(path.join(directory, "node_modules/.bin", bin), ["--help"], directory);
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout.startsWith(`usage: ${bin} `)).toBe(true);
  }
});

test("npx @clockgrove/mcp starts the MCP server against a local world and answers a tool call", async () => {
  const directory = installDirectory as string;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "CLOCKGROVE_TOKEN") env[key] = value;
  }
  env.HOME = directory;
  client = new Client({ name: "clockgrove-mcp-test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: "npx",
      args: ["--no-install", "@clockgrove/mcp", "--origin", ready.origin],
      cwd: directory,
      env,
      stderr: "inherit",
    }),
  );
  expect(client.getServerVersion()).toEqual({ name: "clockgrove-mcp", version });
  const { gameId, answer } = await startGame(client);
  expect(gameId).toMatch(/^.+$/u);
  expect(answer.structured).toMatchObject({ outcome: "done", turn: 0, status: "playing" });
}, 20_000);
