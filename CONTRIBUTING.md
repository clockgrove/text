# Contributing to the Clockgrove text client

Until 1.0, the text client does not accept pull requests from outside contributors: the design is still changing quickly. Issues are welcome, and so are private security reports ([SECURITY.md](SECURITY.md)). The rules below are how the maintainers work, and they will apply to everyone after 1.0.

The text client is licensed under the [MIT License](LICENSE). Contributions are accepted under the MIT License: by opening a pull request you agree that your contribution is licensed under it, and you confirm that you have the right to license it so.

## Before you start

- Set up a checkout with the [Develop](README.md#develop) steps. `pnpm install` brings the engine's SDK and its world toolchain from npm, which is all `pnpm check`, `pnpm test` and `pnpm build` need; a local world also needs PostgreSQL 18 with pgvector on `PATH`.
- Read [AGENTS.md](AGENTS.md) for the repository rules. They apply to human and agent contributors alike.
- A change the engine must make first (a protocol route, a contract, a world the tests can start) is an issue on [clockgrove/clockgrove](https://github.com/clockgrove/clockgrove/issues). The text client then moves `@clockgrove/client` and `clockgrove` to the release that has it.

## Issues

Search the existing issues first. Each issue has a native issue type: `Feature` for a product capability, `Task` for maintenance or investigation, `Bug` for a defect. Each open issue has exactly one priority label: `P0`, `P1` or `P2`.

## Pull requests

- Reference the issue the pull request resolves, for example `Fixes #123`, and keep the pull request to that one outcome.
- Run `pnpm exec biome check --write .`, then `pnpm check`, `pnpm test` and `pnpm build`. Report the commands you ran and their results.
- Never include credentials, secrets, personal data or private source in an issue, a pull request or a commit.

## Security

Report a suspected vulnerability privately, as [SECURITY.md](SECURITY.md) describes, never in a public issue or pull request.
