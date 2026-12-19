# @clockgrove/mcp

<img src="https://raw.githubusercontent.com/clockgrove/clockgrove/main/assets/brand/clockgrove/web/icon-192.png" width="96" height="96" alt="Clockgrove mark: tree rings with a twig and a leafy branch for clock hands">

**Play a [Clockgrove](https://github.com/clockgrove/clockgrove) world in words, from any agent harness over MCP, or in its play view.**

Think Zork, except the world is alive. Its inhabitants perceive, decide and talk on their own, and the world keeps going whether you look or not. You type what you want to do, the world answers, and you read what happened.

## Setup

Add the server to Claude Code or Codex, with the origin of a running world:

```bash
claude mcp add clockgrove -- npx -y @clockgrove/mcp --origin https://world.example
codex mcp add clockgrove -- npx -y @clockgrove/mcp --origin https://world.example
```

The origin is the one a world host prints in its ready line. A local world comes from the engine's toolchain, for example `npx clockgrove world dev --pack <pack> --port 8787`, which serves `http://127.0.0.1:8787`. `CLOCKGROVE_ORIGIN` may stand in for `--origin`.

Over streamable HTTP, the server serves `http://127.0.0.1:3333/mcp`, stateless; `--host` binds elsewhere:

```bash
npx -y @clockgrove/mcp --origin https://world.example --http 3333
claude mcp add --transport http clockgrove http://127.0.0.1:3333/mcp
```

`npx -y @clockgrove/mcp --help` lists the options.

Playing needs no account: each new game gets a guest identity from the world's trusted guest issuer, held only in the server's memory. A player with a token from an issuer the world trusts plays as themselves by giving it in `CLOCKGROVE_TOKEN` (stdio) or the `Authorization: Bearer` header (HTTP). No token is written anywhere.

## Tools

The server starts a private game on a Clockgrove world and plays it in the player's own words. It plays through `PrivateGameClient` from `@clockgrove/client` against the world origin's `/v1/private-games`.

- `start_game` returns a game id that every later call passes.
- `act` takes a game id and a command in words; it takes one turn when the world accepts it.
- `state`, `why` (the last refusal's rule and the score's reasons) and `recap` (the whole picture, for an agent that lost its context) only read; none of them advances the world.

The command words are `look`/`l`, `go <exit>` and the directions `n`, `s`, `e`, `w`, `u`, `d` (and `ne`, `nw`, `se`, `sw`), `take`/`get`, `drop`, `put <thing> in|on <container>`, `use <tool> on <target> to strike|pry|open|consume`, `light`, `put out`, `listen`, `touch`, `inventory`/`i`, `x <thing>` and `why`. An unknown command costs no turn, and the answer names the words it recognised.

Every answer is prose plus the facts (where you are, the exits, what you see, what you carry, what you perceived since your last action) within 400 tokens, the same facts as MCP structured content, and one outcome: done, not understood, impossible (with a short code such as `blocked`, `not-here`, `not-carried` or `too-dark`, and the world's sentence), no effect, needs clarification, or ended.

## The play view

The play view is one HTML page, built once into `dist/view/index.html` and delivered two ways:

- As an [MCP App](https://github.com/modelcontextprotocol/ext-apps): `start_game` links the resource `ui://clockgrove/play.html`, which hosts that render MCP Apps show beside the conversation. The view plays through app-only tools (`view_session`, `view_ticket`, `view_act`, `view_state`) that the host keeps from the model.
- As a page at `/` of the HTTP server, for example `http://127.0.0.1:3333/`.

Either way the view follows the world live and keeps your token in memory only: never in storage, a URL or a log. The MCP server reads the player's place in the world and asks the world for each short-lived connection ticket with your token; the view opens its live WebSocket straight to the world with that ticket, so the live feed never carries your token, over stdio or HTTP alike. The world's origin must be reachable from where the view runs.

A game played on your own token goes on after the server restarts. A guest game ends when the server restarts, since its guest token is never written anywhere; its id then answers `ended` with the code `guest-game-ended`, and you start a new game.

## Requirements

- [Node.js](https://nodejs.org/) 24 or newer (24.21 or later) to install and run the package.
- A running Clockgrove world, reachable at its origin.

## How it fits

```text
 your world pack ──▶  Clockgrove engine  ◀── protocol ──▶  @clockgrove/mcp     (players, in words)
                      simulation, journal,                  clockgrove/console  (world owners)
                      runtime, AI agents                    clockgrove/threejs  (browser players)
                                                            clockgrove/godot    (Godot games)
```

The world is the engine's. The server and its play view hold no world state and make none up: everything you read comes from the engine's answers. Your harness's AI, or the play view's own, only turns your words into requests the engine understands and the engine's results into prose. The world checks the player's token on every request.

The engine has no UI. To the engine this server is one more client: it uses only the engine's TypeScript client SDK and its HTTP protocol. The engine never depends on it.

## Status

This is early, pre-1.0 software. Interfaces may change between minor versions before 1.0. Issues are welcome. Pull requests from outside contributors are not accepted before 1.0.

To build and test from a checkout, see [Develop](https://github.com/clockgrove/text/blob/main/CONTRIBUTING.md#develop) in CONTRIBUTING.md. `pnpm build` also builds the play view into `dist/view/`, `pnpm dev` runs a local world and the server and prints the page's URL and a player token, and `pnpm journeys` runs the play view's browser journeys (after `pnpm build`; `pnpm exec playwright install chromium` once). [AGENTS.md](https://github.com/clockgrove/text/blob/main/AGENTS.md) has the rules for human and agent contributors alike.

## Help, security and licence

- Questions and bugs: [issues](https://github.com/clockgrove/text/issues).
- Security: report privately, as [SECURITY.md](https://github.com/clockgrove/text/blob/main/SECURITY.md) describes.
- Licence: [MIT](https://github.com/clockgrove/text/blob/main/LICENSE).
