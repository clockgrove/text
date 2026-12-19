// The text play for Clockgrove worlds: an MCP server that renders the engine's answers as words. It
// holds no world state and reaches the engine only through @clockgrove/client and the protocol.
export { COMMON_WORDS, type Command, parseCommand } from "./commands.ts";
export { Games } from "./games.ts";
export {
  type Facts,
  type Outcome,
  type Rendered,
  render,
  type Structured,
  type View,
} from "./render.ts";
export { createServer, runStdio, startHttpServer } from "./server.ts";
