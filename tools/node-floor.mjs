// The Node.js floor (AGENTS.md): the package runs on Node 24. Its `engines.node` is the range the engine's
// published toolchain (`clockgrove`) declares, with 24 as its floor major; its source type-checks against
// the `@types/node` of that major, so a call to an API Node 24 lacks fails `tsc`; and tsc, which bundles
// nothing and emits at `target`, targets no ECMAScript edition newer than Node 24 runs (ES2024). The
// toolchain's manifest is read as a file, never imported. Run by `pnpm check`.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const json = async (file) => JSON.parse(await readFile(path.join(root, file), "utf8"));
const FLOOR = 24;
const NEWEST_EDITION = 2024;

const manifest = await json("package.json");
const toolchain = await json("node_modules/clockgrove/package.json");
const { compilerOptions } = await json("tsconfig.base.json");

const problems = [];
const range = manifest.engines?.node;
if (range !== toolchain.engines?.node)
  problems.push(
    `package.json engines.node is ${range}; the toolchain clockgrove declares ${toolchain.engines?.node}`,
  );
const floor = Number(/^>=(\d+)\.\d+\.\d+$/u.exec(range ?? "")?.[1]);
if (floor !== FLOOR)
  problems.push(`package.json engines.node ${range} has no >=${FLOOR}.x.y floor`);
const types = manifest.devDependencies?.["@types/node"];
if (Number(/^(\d+)\./u.exec(types ?? "")?.[1]) !== floor)
  problems.push(`package.json devDependency @types/node is ${types}; its major must be ${floor}`);
for (const edition of [compilerOptions.target, ...(compilerOptions.lib ?? [])]) {
  const year = Number(/^ES(\d{4})(?:\.|$)/iu.exec(edition ?? "")?.[1]);
  if (!(year <= NEWEST_EDITION))
    problems.push(`tsconfig.base.json targets ${edition}; Node ${FLOOR} runs ES${NEWEST_EDITION}`);
}
if (problems.length > 0) {
  process.stderr.write(`Node.js floor broken:\n${problems.join("\n")}\n`);
  process.exit(1);
}
