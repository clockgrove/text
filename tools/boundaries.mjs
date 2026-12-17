// The text client's dependency rule (AGENTS.md): it talks to the engine only through @clockgrove/client,
// the SDK the engine publishes on npm, and the protocol. The client's source imports nothing else from
// the engine, and beside Node.js's built-ins nothing else at all until a pull request names a new
// package here. No source, test, script or config imports a path in the engine checkout (.clockgrove/)
// or another engine package, and no Vitest config names the checkout (an alias of `vitest` to the
// engine's copy, say): a local world is the engine's world command, run as a process
// (tools/local-world.mjs). Run by `pnpm check`.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "src");
const APP_PACKAGES = new Set(["@clockgrove/client"]);
const SOURCE = /\.(?:[cm]?[jt]s|tsx)$/u;
const CONFIG = /^vite(?:st)?(?:\.[\w-]+)*\.config\.[cm]?[jt]s$/u;
const SKIPPED = new Set(["node_modules", "dist", ".clockgrove", ".git"]);

/** The source files under `directory`, outside dependencies, builds and the engine checkout. */
async function files(directory, recursive = true) {
  const entries = await readdir(directory, { withFileTypes: true, recursive });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        SOURCE.test(entry.name) &&
        !path
          .relative(root, entry.parentPath)
          .split(path.sep)
          .some((part) => SKIPPED.has(part)),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Every static import or re-export of a file and every `import()` with its specifier. */
function imports(file, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      found.push({ specifier: node.moduleSpecifier.text });
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments;
      found.push({
        specifier:
          argument !== undefined && ts.isStringLiteralLike(argument)
            ? argument.text
            : (argument?.getText(ast) ?? ""),
        dynamic: true,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

const problems = [];
for (const file of await files(app)) {
  for (const { specifier, dynamic } of imports(file, await readFile(file, "utf8"))) {
    const relative = specifier.startsWith(".");
    const inside =
      relative && !path.relative(app, path.resolve(path.dirname(file), specifier)).startsWith("..");
    if (dynamic || !(inside || specifier.startsWith("node:") || APP_PACKAGES.has(specifier)))
      problems.push(`${path.relative(root, file)}: imports ${specifier}`);
  }
}
const everywhere = [
  ...(await files(root, false)),
  ...(
    await Promise.all(["src", "test", "tools", "scripts"].map((dir) => files(path.join(root, dir))))
  ).flat(),
];
for (const file of everywhere) {
  const source = await readFile(file, "utf8");
  const name = path.relative(root, file);
  for (const { specifier } of imports(file, source)) {
    const engine = /^@clockgrove\/(?!client$)/u.test(specifier);
    const target = specifier.startsWith(".")
      ? path.relative(root, path.resolve(path.dirname(file), specifier))
      : specifier;
    if (engine || target.split(/[\\/]/u).includes(".clockgrove"))
      problems.push(
        `${name}: imports ${specifier}; reach the engine through @clockgrove/client or its world command`,
      );
  }
  if (CONFIG.test(path.basename(file)) && source.includes(".clockgrove"))
    problems.push(`${name}: a Vite or Vitest config names the engine checkout (.clockgrove)`);
}
if (problems.length > 0) {
  process.stderr.write(`Dependency boundary broken:\n${problems.join("\n")}\n`);
  process.exit(1);
}
