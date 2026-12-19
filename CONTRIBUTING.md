# Contributing to @clockgrove/mcp

Until 1.0, the MCP server does not accept pull requests from outside contributors: the design is still changing quickly. Issues are welcome, and so are private security reports ([SECURITY.md](SECURITY.md)). The rules below are how the maintainers work, and they will apply to everyone after 1.0.

`@clockgrove/mcp` is licensed under the [MIT License](LICENSE). Contributions are accepted under the MIT License: by opening a pull request you agree that your contribution is licensed under it, and you confirm that you have the right to license it so.

## Before you start

- Set up a checkout with the [Develop](#develop) steps. `pnpm install` brings the engine's SDK and its world toolchain from npm, which is all `pnpm check`, `pnpm test` and `pnpm build` need; a local world also needs PostgreSQL 18 with pgvector on `PATH`.
- Read [AGENTS.md](AGENTS.md) for the repository rules. They apply to human and agent contributors alike.
- A change the engine must make first (a protocol route, a contract, a world the tests can start) is an issue on [clockgrove/clockgrove](https://github.com/clockgrove/clockgrove/issues). The MCP server then moves `@clockgrove/client` and `clockgrove` to the release that has it.

## Develop

You need [Node.js 26.15.0](https://nodejs.org/) with Corepack; [mise](https://mise.jdx.dev/) installs the right Node.js and pnpm from `mise.toml`.

```bash
corepack enable
pnpm install --frozen-lockfile --ignore-scripts   # the MCP server, the engine's SDK and its world toolchain, from npm
pnpm check   # format, import boundaries and types
pnpm test    # tests
pnpm build   # dist/
```

The MCP server builds against the engine's SDK, `@clockgrove/client`, and runs its local world with the engine's toolchain, `clockgrove`, each at one exact version in [`package.json`](package.json). `pnpm check` and `pnpm build` need nothing else. `pnpm test` plays the test pack on a local world, so it, like any local world, also needs [PostgreSQL 18](https://www.postgresql.org/) with [pgvector](https://github.com/pgvector/pgvector) 0.8 on `PATH`:

```bash
pnpm exec clockgrove world dev --pack test/world/pack --port 0   # a local world on this repository's test pack
```

To run the built server from the checkout, use `node dist/cli.js --origin <origin>` where the README uses `npx -y @clockgrove/mcp`.

## Issues

Search the existing issues first. Each issue has a native issue type: `Feature` for a product capability, `Task` for maintenance or investigation, `Bug` for a defect. Each open issue has exactly one priority label: `P0`, `P1` or `P2`.

## Pull requests

- Reference the issue the pull request resolves, for example `Fixes #123`, and keep the pull request to that one outcome.
- Run `pnpm exec biome check --write .`, then `pnpm check`, `pnpm test` and `pnpm build`. Report the commands you ran and their results.
- Never include credentials, secrets, personal data or private source in an issue, a pull request or a commit.

## Releases

To release, raise `version` in `package.json` in a pull request. After the merge, the release workflow publishes `@clockgrove/mcp` to npm with provenance. An unchanged version publishes nothing. `node tools/release.mjs dry-run "$TMPDIR/release"` previews the package: its name, version and file list.

## Security

Report a suspected vulnerability privately, as [SECURITY.md](SECURITY.md) describes, never in a public issue or pull request.
