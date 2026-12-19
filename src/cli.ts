#!/usr/bin/env node
// clockgrove-text --origin <url> [--http <port> [--host <host>]]: the MCP server, over stdio by default.
import { parseArgs } from "node:util";
import { runStdio, startHttpServer } from "./server.ts";

const USAGE = "usage: clockgrove-text --origin <url> [--http <port> [--host <host>]]\n";

const { values } = parseArgs({
  options: {
    origin: { type: "string" },
    http: { type: "string" },
    host: { type: "string" },
  },
});
const origin = values.origin ?? process.env.CLOCKGROVE_ORIGIN;
if (origin === undefined || origin === "") {
  process.stderr.write(USAGE);
  process.exit(2);
}
if (values.http === undefined) {
  await runStdio({ origin, token: process.env.CLOCKGROVE_TOKEN || undefined });
} else {
  const port = Number(values.http);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { url } = await startHttpServer({ origin, port, host: values.host });
  process.stderr.write(`clockgrove-text listening on ${url}\n`);
}
