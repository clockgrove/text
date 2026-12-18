# Clockgrove text

**Play a [Clockgrove](https://github.com/clockgrove/clockgrove) world in words: look around, move, talk to its inhabitants and act, from any agent harness over MCP, and later from a web chat page.**

Think Zork, except the world is alive. Its inhabitants perceive, decide and talk on their own, and the world keeps going whether you look or not. This repository is an MCP server that gives a player a text view of it, and later a web chat page: you type what you want to do, the world answers, and you read what happened.

The world is the engine's. The MCP server holds no world state and makes none up: everything you read comes from the engine's answers. Your harness's AI, or the web page's own, only turns your words into requests the engine understands and the engine's results into prose. It connects to a running world with a token from the game's own identity provider, and the world checks that token on every request.

## How it fits

```text
 your world pack ──▶  Clockgrove engine  ◀── protocol ──▶  this MCP server     (players, in words)
                      simulation, journal,                  clockgrove/console  (world owners)
                      runtime, AI agents                    clockgrove/threejs  (browser players)
                                                            clockgrove/godot    (Godot games)
```

The engine has no UI. To the engine this MCP server is one more client: it uses only the engine's TypeScript client SDK and its HTTP protocol. The engine never depends on it.

## Status

This is early, pre-1.0 software with no release. Issues are welcome. Pull requests from outside contributors are not accepted before 1.0.

## Develop

You need [Node.js 26.15.0](https://nodejs.org/) with Corepack; [mise](https://mise.jdx.dev/) installs the right Node.js and pnpm from `mise.toml`.

```bash
corepack enable
pnpm install --frozen-lockfile --ignore-scripts   # the MCP server, the engine's SDK and its world toolchain, from npm
pnpm check   # format, import boundaries and types
pnpm test    # tests
pnpm build   # dist/
```

The MCP server builds against the engine's SDK, `@clockgrove/client`, and runs its local world with the engine's toolchain, `clockgrove`, each at one exact version in [`package.json`](package.json). `pnpm check`, `pnpm test` and `pnpm build` need nothing else. Only a local world also needs [PostgreSQL 18](https://www.postgresql.org/) with [pgvector](https://github.com/pgvector/pgvector) 0.8 on `PATH`:

```bash
pnpm exec clockgrove world dev --pack test/world/pack --port 0   # a local world on this repository's test pack
```

[AGENTS.md](AGENTS.md) has the rules for human and agent contributors alike.

## Help, security and licence

- Questions and bugs: [issues](https://github.com/clockgrove/text/issues).
- Security: report privately, as [SECURITY.md](SECURITY.md) describes.
- Licence: [MIT](LICENSE).
