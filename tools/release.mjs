// Stages, previews and publishes @clockgrove/mcp from CI, following the engine's
// scripts/ci/npm-release.mjs: `build` packs only a version above every published one,
// `dry-run` shows the staged package through `npm publish --dry-run`, and `publish`
// releases a tarball that `build` staged, with provenance.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const name = "@clockgrove/mcp";
const repository = "git+https://github.com/clockgrove/text.git";
const registry = "https://registry.npmjs.org";
const stable = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const root = resolve(import.meta.dirname, "..");

export function isNewRelease(version, versions) {
  assert.match(version, stable);
  return Object.keys(versions).every(
    (published) =>
      !stable.test(published) || version.localeCompare(published, "en", { numeric: true }) > 0,
  );
}

export function registryPackageUrl(packageName) {
  return `${registry}/${encodeURIComponent(packageName)}`;
}

async function publishedVersions() {
  const response = await fetch(registryPackageUrl(name), {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (response.status === 404) return {};
  assert.equal(response.status, 200, `Cannot read ${name} from npm: ${response.status}`);
  const result = await response.json();
  assert.equal(result.name, name);
  assert.ok(
    result.versions && typeof result.versions === "object" && !Array.isArray(result.versions),
  );
  return result.versions;
}

async function digest(file) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

async function stage(file, output) {
  await rm(join(root, "dist"), { recursive: true, force: true });
  execFileSync("pnpm", ["run", "build"], { cwd: root, stdio: "inherit" });
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", output], {
      cwd: root,
      encoding: "utf8",
    }),
  );
  assert.equal(packed.filename, basename(file));
  await writeFile(`${file}.sha256`, `${await digest(file)}  ${basename(file)}\n`);
}

async function verify(file, version) {
  assert.equal(
    await readFile(`${file}.sha256`, "utf8"),
    `${await digest(file)}  ${basename(file)}\n`,
  );
  const manifest = JSON.parse(
    execFileSync("tar", ["-xzOf", file, "package/package.json"], { encoding: "utf8" }),
  );
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.repository.url, repository);
  const entries = new Set(
    execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n").filter(Boolean),
  );
  const targets = Object.values(manifest.bin ?? {});
  assert.ok(targets.length > 0, "The package must declare its command");
  for (const target of targets) {
    assert.ok(entries.has(join("package", target)), `The command target ${target} is not packed`);
  }
}

function npmPublish(file, flags) {
  execFileSync(
    "npm",
    ["publish", ...flags, "--access", "public", "--ignore-scripts", "--registry", registry, file],
    { stdio: "inherit" },
  );
}

async function release(mode, output) {
  const source = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.equal(source.name, name);
  const version = source.version;
  assert.match(version, stable);
  const file = join(output, `clockgrove-mcp-${version}.tgz`);
  if (mode === "publish" && !existsSync(file)) return;
  if (mode !== "dry-run" && !isNewRelease(version, await publishedVersions())) {
    console.log(`Skipping ${name}@${version}: no version increase`);
    return;
  }
  if (mode !== "publish") await stage(file, output);
  await verify(file, version);
  if (mode === "dry-run") npmPublish(file, ["--dry-run", "--offline"]);
  if (mode === "publish") npmPublish(file, ["--provenance"]);
  if (mode === "build" && process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, "ready=true\n");
}

if (import.meta.main) {
  const [mode, directory] = process.argv.slice(2);
  assert.ok(
    ["dry-run", "build", "publish"].includes(mode) && directory,
    "Usage: node tools/release.mjs <dry-run|build|publish> <dir>",
  );
  const output = resolve(directory);
  if (mode !== "publish") await mkdir(output, { recursive: true });
  await release(mode, output);
}
