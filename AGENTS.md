# Clockgrove text development instructions

This repository is Clockgrove's text play: a public, MIT-licensed MCP server, and later a web chat page, through which a player looks, moves, talks and acts in a world through text alone. Call it the MCP server (or the web page), not a client: to the engine it is a client, but to the player and their harness it is a server. Tokens come from the game's identity provider: it issues none and signs no one in. The owner tools live in [clockgrove/console](https://github.com/clockgrove/console) and the 3D player client in [clockgrove/threejs](https://github.com/clockgrove/threejs); do not add them here.

## The engine boundary

- **Build against the published SDK.** The client depends on the engine's SDK as an outside game would: `@clockgrove/client` from npm, at one exact version. Its protocol types and decoders come from that package; the engine's private packages are never imported or linked. A protocol type or decoder the SDK does not export is an issue on the engine, never a copy here.
- **Pin the engine's local world by commit.** `CLOCKGROVE_COMMIT` holds one full commit of [clockgrove/clockgrove](https://github.com/clockgrove/clockgrove) whose world command the tests run. `bash scripts/clockgrove.sh fetch` installs it into `.clockgrove/`, which Git ignores; `pnpm install`, `pnpm check`, `pnpm test` and `pnpm build` do not need it. Never edit `.clockgrove/`; a change the engine must make is an issue on the engine, and the client moves the pin once it lands.
- **Talk to the engine only through `@clockgrove/client` and the protocol.** `src/` imports nothing else from the engine; `tools/boundaries.mjs` (run by `pnpm check`) enforces it and lists the packages `src/` may import.
- **The world is the engine's.** The MCP server and the web page hold no world state and never invent any: what a player sees, where they are, who is there and what happened all come from the engine's answers. The AI they run (an interpreter, a narrator) only turns the player's text into engine requests and the engine's results into prose. It adds no fact the engine did not return and decides nothing the engine decides.
- **Render the engine's perception feed.** What a player saw and heard comes from the engine's per-viewer perception feed, decided by the same rules that decide what characters perceive. They render that feed as text; it never works out perception itself.
- **Upstream never depends on downstream.** The engine knows nothing of this repository. Never ask it to import, test or special-case this repository.
- **No engine internals in tests either.** No source, test, script or config imports a path under `.clockgrove/` or an engine package beside the client, and no Vitest config names `.clockgrove/` (`tools/boundaries.mjs` checks it). A world is the engine's world command, run as a process: `node .clockgrove/scripts/dev-world.mjs` (`tools/local-world.mjs`), reached through the protocol with the credentials its ready line prints. State the protocol cannot create is not seeded behind it.
- **Engine behaviour is tested in the engine.** A test here proves what the MCP server or the web page shows and sends through the real path, against a real world. It does not re-prove what the runtime authorizes, records or computes.

## Rules

- **Pre-release means no backward compatibility.** When the engine changes a route or a contract, move the pin and change the client in the same pull request. No shims, fallbacks for an older engine or version checks.
- **Hard razor on tests.** Keep a test only when it proves real user-visible behaviour through the real path. No test file runs longer than 60 s (`test/test-file-limit.mjs`).
- **Keep CI light.** `ci.yml` (every pull request and merge-queue entry) runs only the fast jobs: REUSE, `pnpm check`, `pnpm test`, `pnpm build`.
- **Pin every Action by its full commit SHA** with its version in a comment, on the engine's runner image (`ubuntu-26.04`).
- **Credentials stay in memory.** A player's token is never written to storage, a URL or a log, and never read from a URL.
- Run every command through `mise exec --` (or an activated mise shell): `mise.toml` pins Node.js and pnpm.
- Never use `pgrep -f` or `pkill -f`.
- Use an existing library before writing your own, and name the choice in the pull request.
- GitHub issues, pull requests and checks are the delivery record. File every issue with Pendulum's `pendulum file-issue` (the `pendulum-file` skill): it sets the native issue type (`Feature`, `Task` or `Bug`) and exactly one of `P0`, `P1`, `P2`, refuses an issue without both and verifies both once filed.

## Commands

- `bash scripts/clockgrove.sh fetch`: the pinned engine, needed only to start a local world.
- `bash scripts/clockgrove.sh toolchain postgresql pgvector`: PostgreSQL and pgvector for a local world.
- `pnpm check`: Biome, the dependency boundary, type-check.
- `pnpm test`: the tests in `test/`.
- `pnpm build`: the compiled client in `dist/`.
