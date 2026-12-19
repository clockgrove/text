# Clockgrove text

**Play a [Clockgrove](https://github.com/clockgrove/clockgrove) world in words: look around, move, talk to its inhabitants and act, from any agent harness over MCP, or in its play view.**

Think Zork, except the world is alive. Its inhabitants perceive, decide and talk on their own, and the world keeps going whether you look or not. This repository is an MCP server that gives a player a text view of it, and a play view of the same game: you type what you want to do, the world answers, and you read what happened.

The world is the engine's. The MCP server and its play view hold no world state and makes none up: everything you read comes from the engine's answers. Your harness's AI, or the web page's own, only turns your words into requests the engine understands and the engine's results into prose. It connects to a running world with a token the world trusts (a guest token the world issues for each new game, or the player's own from the game's identity provider), and the world checks that token on every request.

## How it fits

```text
 your world pack ──▶  Clockgrove engine  ◀── protocol ──▶  this MCP server     (players, in words)
                      simulation, journal,                  clockgrove/console  (world owners)
                      runtime, AI agents                    clockgrove/threejs  (browser players)
                                                            clockgrove/godot    (Godot games)
```

The engine has no UI. To the engine this MCP server is one more client: it uses only the engine's TypeScript client SDK and its HTTP protocol. The engine never depends on it.

## Play

The MCP server lets a person or an AI agent start a private game on a Clockgrove world and play it in their own words. It plays through `PrivateGameClient` from `@clockgrove/client` against the world origin's `/v1/private-games`.

Playing needs no account: each new game gets a guest identity from the world's trusted guest issuer, held only in the server's memory. A player with a token from an issuer the world trusts plays as themselves by giving it in `CLOCKGROVE_TOKEN` (stdio) or the `Authorization: Bearer` header (HTTP). No token is written anywhere.

The package is not published, so run the built server from a checkout. Build it with `pnpm install --frozen-lockfile --ignore-scripts && pnpm build`, then add it to Claude Code or Codex:

```bash
claude mcp add clockgrove -- node /path/to/text/dist/cli.js --origin http://127.0.0.1:8787
codex mcp add clockgrove -- node /path/to/text/dist/cli.js --origin http://127.0.0.1:8787
```

The origin is the one a world host prints in its ready line, for example `pnpm exec clockgrove world dev --pack test/world/pack --port 8787`. `CLOCKGROVE_ORIGIN` may stand in for `--origin`.

Over streamable HTTP, `node dist/cli.js --origin <origin> --http 3333` serves `http://127.0.0.1:3333/mcp`, stateless; `--host` binds elsewhere:

```bash
claude mcp add --transport http clockgrove http://127.0.0.1:3333/mcp
```

The tools:

- `start_game` returns a game id that every later call passes.
- `act` takes a game id and a command in words; it takes one turn when the world accepts it.
- `state`, `why` (the last refusal's rule and the score's reasons) and `recap` (the whole picture, for an agent that lost its context) only read; none of them advances the world.

The command words are `look`/`l`, `go <exit>` and the directions `n`, `s`, `e`, `w`, `u`, `d` (and `ne`, `nw`, `se`, `sw`), `take`/`get`, `drop`, `put <thing> in|on <container>`, `use <tool> on <target> to strike|pry|open|consume`, `light`, `put out`, `listen`, `touch`, `inventory`/`i`, `x <thing>` and `why`. An unknown command costs no turn, and the answer names the words it recognised.

Every answer is prose plus the facts (where you are, the exits, what you see, what you carry, what you perceived since your last action) within 400 tokens, the same facts as MCP structured content, and one outcome: done, not understood, impossible (with a short code such as `blocked`, `not-here`, `not-carried` or `too-dark`, and the world's sentence), no effect, needs clarification, or ended.

## The play view

The play view is one HTML page, built once into `dist/view/index.html` and delivered two ways:

- As an [MCP App](https://github.com/modelcontextprotocol/ext-apps): `start_game` links the resource `ui://clockgrove/play.html`, which hosts that render MCP Apps show beside the conversation. The view plays through app-only tools (`view_session`, `view_act`, `view_state`) that the host keeps from the model.
- As a page at `/` of the HTTP server, for example `http://127.0.0.1:3333/`.

Either way the view follows the world live and keeps your token in memory only: never in storage, a URL or a log. Over HTTP it reaches the world's live routes (`/v1/runtime/world-directory`, `/v1/connection-tickets`, the `/v1/projection` WebSocket) through the server itself, which relays them with CORS.

A game played on your own token goes on after the MCP server restarts. A guest game ends when the MCP server restarts, since its guest token is never written anywhere; its id then answers `ended` with the code `guest-game-ended`, and you start a new game.

## Status

This is early, pre-1.0 software with no release. Issues are welcome. Pull requests from outside contributors are not accepted before 1.0.

## Develop

You need [Node.js 26.15.0](https://nodejs.org/) with Corepack; [mise](https://mise.jdx.dev/) installs the right Node.js and pnpm from `mise.toml`.

```bash
corepack enable
pnpm install --frozen-lockfile --ignore-scripts   # the MCP server, the engine's SDK and its world toolchain, from npm
pnpm check   # format, import boundaries and types
pnpm test    # tests
pnpm build   # dist/, with the play view in dist/view/
pnpm dev     # a local world and the server; prints the page's URL and a player token
pnpm journeys   # browser journeys of the play view (after pnpm build)
```

The MCP server builds against the engine's SDK, `@clockgrove/client`, and runs its local world with the engine's toolchain, `clockgrove`, each at one exact version in [`package.json`](package.json). The play view uses `@modelcontextprotocol/ext-apps` and is bundled into one file by Vite with `vite-plugin-singlefile`; its journeys run in Playwright with `@axe-core/playwright` (`pnpm exec playwright install chromium` once). `pnpm check` and `pnpm build` need nothing else. `pnpm test`, `pnpm dev` and `pnpm journeys` play the test pack on a local world, so they, like any local world, also need [PostgreSQL 18](https://www.postgresql.org/) with [pgvector](https://github.com/pgvector/pgvector) 0.8 on `PATH`:

```bash
pnpm exec clockgrove world dev --pack test/world/pack --port 0   # a local world on this repository's test pack
```

[AGENTS.md](AGENTS.md) has the rules for human and agent contributors alike.

## Help, security and licence

- Questions and bugs: [issues](https://github.com/clockgrove/text/issues).
- Security: report privately, as [SECURITY.md](SECURITY.md) describes.
- Licence: [MIT](LICENSE).
