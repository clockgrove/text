// Global setup of the journeys: the world and the MCP server (journeys/serve.mjs, in its own Node process,
// which runs src/ as `pnpm dev` does), and the reference MCP Apps host (journeys/host) bundled with vite
// and served beside a proxy of the server's /mcp, so the host's MCP client reaches it from its own origin.
// What the journeys need is passed in JOURNEY_SESSION, in memory only; the returned function tears it down.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { build } from "vite";
import type { Served } from "./harness.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

/** The first line `child` prints, or a rejection when it exits first. */
function firstLine(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    if (child.stdout === null) throw new Error("the world's output is not piped");
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => {
      lines.close();
      resolve(line);
    });
    child.once("exit", (how) => reject(new Error(`journeys/serve.mjs exited (${how})`)));
  });
}

/** Serves the built host from `directory` and forwards `/mcp` to `mcp`. */
async function serveHost(directory: string, mcp: string) {
  const target = new URL(mcp);
  const http = createServer((incoming, outgoing) => {
    const { pathname } = new URL(incoming.url ?? "/", "http://host");
    if (pathname === "/mcp") {
      const upstream = request(
        target,
        { method: incoming.method, headers: { ...incoming.headers, host: target.host } },
        (answer) => {
          outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(outgoing);
        },
      );
      upstream.on("error", () => {
        if (!outgoing.headersSent) outgoing.writeHead(502);
        outgoing.end();
      });
      incoming.pipe(upstream);
      return;
    }
    const file = path.join(directory, path.normalize(pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(directory + path.sep)) {
      outgoing.writeHead(404).end();
      return;
    }
    readFile(file).then(
      (body) =>
        outgoing
          .writeHead(200, {
            "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
          })
          .end(body),
      () => outgoing.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}

export default async function setup(): Promise<() => Promise<void>> {
  const hostDirectory = await mkdtemp(path.join(tmpdir(), "clockgrove-journey-host-"));
  await build({
    configFile: false,
    root: path.join(import.meta.dirname, "host"),
    logLevel: "warn",
    build: { outDir: hostDirectory, emptyOutDir: true },
  });
  const world = spawn(process.execPath, [path.join(import.meta.dirname, "serve.mjs")], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve) => world.once("exit", () => resolve()));
  let host: Awaited<ReturnType<typeof serveHost>> | undefined;
  const teardown = async () => {
    if (world.exitCode === null) world.kill("SIGTERM");
    await Promise.all([exited, host?.close()]);
    await rm(hostDirectory, { recursive: true, force: true });
  };
  try {
    const served = JSON.parse(await firstLine(world)) as Omit<Served, "host">;
    host = await serveHost(hostDirectory, served.mcp);
    process.env.JOURNEY_SESSION = JSON.stringify({ ...served, host: host.url } satisfies Served);
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
