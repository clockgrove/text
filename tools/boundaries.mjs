// The text client's dependency rule (AGENTS.md): it talks to the engine only through @clockgrove/client,
// the SDK the engine publishes on npm, and the protocol. The client's source (src/, its browser view in
// src/view/ included) imports nothing else from the engine, and beside Node.js's built-ins nothing else
// at all but the packages named here (any of their subpaths): the official MCP TypeScript SDK
// (@modelcontextprotocol/sdk), its MCP Apps extension (@modelcontextprotocol/ext-apps) and zod, the
// schema library its tools take, until a pull request names a new one. No source, test, journey,
// script or config imports another engine package or the world toolchain (`clockgrove`): a local world
// is the toolchain's world command, run as a process (tools/local-world.mjs). Run by `pnpm check`.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "src");
const APP_PACKAGES = new Set([
  "@clockgrove/client",
  "@modelcontextprotocol/ext-apps",
  "@modelcontextprotocol/sdk",
  "zod",
]);
const SOURCE = /\.(?:[cm]?[jt]s|tsx)$/u;
const SKIPPED = new Set(["node_modules", "dist", ".git"]);

/** The source files under `directory`, outside dependencies and builds; none when it does not exist. */
async function files(directory, recursive = true) {
  const entries = await readdir(directory, { withFileTypes: true, recursive }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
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

/** The package a bare specifier names: `@scope/name` or `name`, without its subpath. */
function packageName(specifier) {
  return specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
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
    if (
      dynamic ||
      !(inside || specifier.startsWith("node:") || APP_PACKAGES.has(packageName(specifier)))
    )
      problems.push(`${path.relative(root, file)}: imports ${specifier}`);
  }
}
const everywhere = [
  ...(await files(root, false)),
  ...(
    await Promise.all(
      ["src", "test", "journeys", "tools", "scripts"].map((dir) => files(path.join(root, dir))),
    )
  ).flat(),
];
for (const file of everywhere) {
  const source = await readFile(file, "utf8");
  const name = path.relative(root, file);
  for (const { specifier } of imports(file, source)) {
    if (/^@clockgrove\/(?!client$)|^clockgrove(?:\/|$)/u.test(specifier))
      problems.push(
        `${name}: imports ${specifier}; reach the engine through @clockgrove/client or its world command`,
      );
  }
}
if (problems.length > 0) {
  process.stderr.write(`Dependency boundary broken:\n${problems.join("\n")}\n`);
  process.exit(1);
}
