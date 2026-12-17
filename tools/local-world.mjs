// A local world from the pinned engine's world command (`.clockgrove/scripts/dev-world.mjs`,
// clockgrove/clockgrove#666; its runbook is docs/runbooks/development.md, "Local world"). The command
// is run with node directly, not through pnpm, so its stdout carries the ready line alone and a
// SIGTERM reaches it. For tests that drive the client against a real world.
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const WORLD_COMMAND = path.join(root, ".clockgrove/scripts/dev-world.mjs");

/**
 * Starts a world on a free loopback port, in the pack's named `scenario` when one is given
 * (docs/runbooks/runtime.md, "Local world scenarios"). `ready` resolves with its ready line, parsed
 * (origin, scene, scope, spaces, pack, seed, scenario, owner, player and mcp), and rejects when the world exits first or
 * prints something else. `stop()` sends SIGTERM, at any time, and resolves with the command's exit
 * code; `exited` resolves with it however the world ends. The world's progress and logs go to this
 * process's stderr.
 */
export function startWorld({ seed, scenario, command = WORLD_COMMAND } = {}) {
  const world = spawn(
    process.execPath,
    [
      command,
      "--port",
      "0",
      ...(seed === undefined ? [] : ["--seed", seed]),
      ...(scenario === undefined ? [] : ["--scenario", scenario]),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(world, "exit").then(([code, signal]) => code ?? `signal ${signal}`);
  const stop = () => {
    if (world.exitCode === null && world.signalCode === null) world.kill("SIGTERM");
    return exited;
  };
  world.stdout.setEncoding("utf8");
  const ready = new Promise((resolve, reject) => {
    let output = "";
    const read = (chunk) => {
      output += chunk;
      const end = output.indexOf("\n");
      if (end === -1) return;
      world.stdout.off("data", read);
      // Nothing else comes on stdout; keep draining it so the command never blocks on a full pipe.
      world.stdout.resume();
      let line;
      try {
        line = JSON.parse(output.slice(0, end));
      } catch {
        // The text itself is not repeated: a ready line carries credentials.
      }
      if (line?.event === "clockgrove.world.ready" && line.version === 1) resolve(line);
      else {
        stop();
        reject(new Error("the world command's first line is not a version 1 ready line"));
      }
    };
    world.stdout.on("data", read);
    world.once("error", reject);
    exited.then((code) =>
      reject(new Error(`the world command exited ${code} before it was ready`)),
    );
  });
  ready.catch(() => undefined);
  return { ready, exited, stop };
}
