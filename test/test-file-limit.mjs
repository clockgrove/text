// Per-file time limit: no test file runs longer than 60 s. Every test config loads this module as a
// setup file, so its beforeAll runs first in each test file and its afterAll runs last (Vitest's
// default "stack" hook order). That span is the file's run time, the duration Vitest reports beside
// the file; a file that took longer fails, naming the file and its duration.
import path from "node:path";
import { afterAll, beforeAll } from "vitest";

const LIMIT_SECONDS = 60;
const root = path.resolve(import.meta.dirname, "..");
let started = performance.now();

beforeAll(() => {
  started = performance.now();
});

// biome-ignore lint/correctness/noEmptyPattern: Vitest parses the first argument as a fixture pattern.
afterAll(({}, suite) => {
  const seconds = (performance.now() - started) / 1000;
  const file = path.relative(root, suite.file?.filepath ?? suite.filepath).replaceAll("\\", "/");
  if (seconds > LIMIT_SECONDS)
    throw new Error(
      `${file} took ${seconds.toFixed(1)} s, over the ${LIMIT_SECONDS} s per-file limit`,
    );
});
