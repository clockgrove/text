// Turns a player's typed command into one request for the engine, or says why it cannot. Pure: no world
// state, no engine call; names stay as the player's words until games.ts resolves them.

/** The ways a tool can be used on a target, as the engine's `use` action names them. */
export const USES = ["strike", "pry", "open", "consume"] as const;
export type Use = (typeof USES)[number];

/** Every direction word and abbreviation, mapped to the full exit name. */
export const DIRECTIONS: Readonly<Record<string, string>> = {
  n: "north",
  s: "south",
  e: "east",
  w: "west",
  u: "up",
  d: "down",
  ne: "northeast",
  nw: "northwest",
  se: "southeast",
  sw: "southwest",
  north: "north",
  south: "south",
  east: "east",
  west: "west",
  up: "up",
  down: "down",
  northeast: "northeast",
  northwest: "northwest",
  southeast: "southeast",
  southwest: "southwest",
};

/** The common command words, for the action tool's description. */
export const COMMON_WORDS =
  "look (l); go <exit> or a direction: north, south, east, west, up, down (n, s, e, w, u, d, ne, nw, se, sw); " +
  "take/get <thing>; drop <thing>; put <thing> in/on <thing>; " +
  "use <tool> on <target> to strike|pry|open|consume; light <thing>; put out <thing>; " +
  "listen; touch; examine/x <thing>; inventory (i); why";

export type Command =
  | { readonly kind: "look" | "inventory" | "why" }
  | { readonly kind: "listen" | "touch" }
  | { readonly kind: "examine"; readonly object: string }
  | { readonly kind: "move"; readonly exit: string }
  | { readonly kind: "take" | "drop" | "light" | "put-out"; readonly object: string }
  | {
      readonly kind: "put";
      readonly object: string;
      readonly container: string;
      readonly preposition: string;
    }
  | { readonly kind: "use"; readonly tool: string; readonly target: string; readonly use: Use }
  | { readonly kind: "clarify"; readonly question: string }
  | { readonly kind: "unknown"; readonly words: string; readonly recognised: readonly string[] };

const ARTICLES = new Set(["the", "a", "an"]);
const VERBS = new Set([
  "look",
  "l",
  "x",
  "examine",
  "inventory",
  "inv",
  "i",
  "go",
  "take",
  "get",
  "pick",
  "drop",
  "put",
  "use",
  "light",
  "extinguish",
  "listen",
  "touch",
  "why",
]);
const PUT_PREPOSITIONS = new Set(["in", "on", "into"]);
const USE_PREPOSITIONS = new Set(["on", "with"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word) && !ARTICLES.has(word));
}

const clarify = (question: string): Command => ({ kind: "clarify", question });

function withObject(
  kind: "take" | "drop" | "light" | "put-out" | "examine",
  object: readonly string[],
  question: string,
): Command {
  return object.length === 0 ? clarify(question) : { kind, object: object.join(" ") };
}

function put(rest: readonly string[]): Command {
  if (rest[0] === "out") return withObject("put-out", rest.slice(1), "Put out what?");
  if (rest.length > 1 && rest.at(-1) === "out") {
    return withObject("put-out", rest.slice(0, -1), "Put out what?");
  }
  const at = rest.findIndex((word, index) => index > 0 && PUT_PREPOSITIONS.has(word));
  if (rest.length === 0 || at === 0) return clarify("Put what?");
  if (at < 0) return clarify(`Put the ${rest.join(" ")} where?`);
  const object = rest.slice(0, at).join(" ");
  const preposition = rest[at] as string;
  const container = rest.slice(at + 1);
  if (container.length === 0) return clarify(`Put the ${object} ${preposition} what?`);
  return { kind: "put", object, container: container.join(" "), preposition };
}

function use(rest: readonly string[]): Command {
  const to = rest.indexOf("to");
  const before = to < 0 ? rest : rest.slice(0, to);
  const after = to < 0 ? [] : rest.slice(to + 1);
  const on = before.findIndex((word) => USE_PREPOSITIONS.has(word));
  const tool = (on < 0 ? before : before.slice(0, on)).join(" ");
  let target = on < 0 ? "" : before.slice(on + 1).join(" ");
  const verb = after[0];
  if (target === "") target = after.slice(1).join(" ");
  if (tool === "") return clarify("Use what?");
  if (target === "") return clarify(`Use the ${tool} on what?`);
  if (!USES.includes(verb as Use)) {
    return clarify(`Use the ${tool} on the ${target} to do what: strike, pry, open or consume?`);
  }
  return { kind: "use", tool, target, use: verb as Use };
}

/** Parses one typed command. */
export function parseCommand(text: string): Command {
  const all = words(text);
  const [verb, ...rest] = all;
  const unknown: Command = {
    kind: "unknown",
    words: all.join(" "),
    recognised: all.filter((word) => VERBS.has(word) || word in DIRECTIONS),
  };
  if (verb === undefined) return unknown;
  const direction = DIRECTIONS[verb];
  if (direction !== undefined)
    return rest.length === 0 ? { kind: "move", exit: direction } : unknown;
  switch (verb) {
    case "look":
    case "l":
      if (rest.length === 0) return { kind: "look" };
      return rest[0] === "at"
        ? withObject("examine", rest.slice(1), "Look at what?")
        : withObject("examine", rest, "Look at what?");
    case "x":
    case "examine":
      return withObject("examine", rest, "Examine what?");
    case "i":
    case "inv":
    case "inventory":
      return rest.length === 0 ? { kind: "inventory" } : unknown;
    case "why":
      return { kind: "why" };
    case "listen":
      return { kind: "listen" };
    case "touch":
      return { kind: "touch" };
    case "go": {
      if (rest.length === 0) return clarify("Go where?");
      const exit = rest.join(" ");
      return { kind: "move", exit: DIRECTIONS[exit] ?? exit };
    }
    case "take":
    case "get":
      return withObject("take", rest, "Take what?");
    case "pick":
      if (rest[0] === "up") return withObject("take", rest.slice(1), "Pick up what?");
      if (rest.length > 1 && rest.at(-1) === "up") {
        return withObject("take", rest.slice(0, -1), "Pick up what?");
      }
      return unknown;
    case "drop":
      return withObject("drop", rest, "Drop what?");
    case "put":
      return put(rest);
    case "extinguish":
      return withObject("put-out", rest, "Put out what?");
    case "light":
      return withObject("light", rest, "Light what?");
    case "use":
      return use(rest);
    default:
      return unknown;
  }
}
