// The open games of one server, in memory only: per game the guest token (never a player's), the handles
// the player has seen and the engine's last answer, keyed to a hash of the token that fetched it. Every fact comes from the engine; this only turns the
// player's words into engine requests and the answers into views.
import { createHash } from "node:crypto";
import {
  ApiRefusal,
  type PrivateGameAction,
  type PrivateGameAnswer,
  PrivateGameClient,
  type PrivateGameJournal,
  type PrivateGameWhyScore,
  type TraceOptions,
} from "@clockgrove/client";
import { type Command, parseCommand } from "./commands.ts";
import {
  factsOf,
  type Label,
  type Outcome,
  playerCode,
  type Rendered,
  render,
  type View,
} from "./render.ts";

function slug(text: string): string {
  const slugged = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slugged === "" ? "thing" : slugged;
}

/** The name a thing goes by until the engine shows its own: nothing taken from its engine id. */
const UNNAMED = "thing";

interface Entry {
  handle: string;
  name: string;
  description?: string;
  /** No perceived name yet: the handle and name are the neutral UNNAMED ones. */
  unnamed?: true;
}

/** The handles of one game: built from perceived names, in order of first perception. */
class Names {
  readonly #byId = new Map<string, Entry>();
  readonly #handles = new Set<string>();
  readonly #places = new Map<string, string>();

  #handle(name: string): string {
    const base = slug(name);
    let handle = base;
    for (let n = 2; this.#handles.has(handle); n++) handle = `${base}-${n}`;
    this.#handles.add(handle);
    return handle;
  }

  #note(id: string, name: string, description?: string): void {
    const known = this.#byId.get(id);
    if (known === undefined || known.unnamed) {
      if (known !== undefined) this.#handles.delete(known.handle);
      this.#byId.set(
        id,
        description === undefined
          ? { handle: this.#handle(name), name }
          : { handle: this.#handle(name), name, description },
      );
      return;
    }
    known.name = name;
    if (description !== undefined) known.description = description;
  }

  /** Makes sure `id` has a handle; one never named gets the neutral UNNAMED one until it is perceived. */
  know(id: string): void {
    if (!this.#byId.has(id)) {
      this.#byId.set(id, { handle: this.#handle(UNNAMED), name: UNNAMED, unnamed: true });
    }
  }

  see(answer: PrivateGameAnswer): void {
    const { look } = answer;
    if (look.ok) {
      if (look.spaceId !== undefined) this.#places.set(look.spaceId, look.name);
      for (const entity of look.entities) this.#note(entity.id, entity.name, entity.description);
    }
    for (const thing of answer.found ?? []) this.#note(thing.id, thing.name);
    for (const id of answer.inventory) this.know(id);
  }

  label(id: string): Label {
    this.know(id);
    const entry = this.#byId.get(id) as Entry;
    return entry.description === undefined
      ? { id: entry.handle, name: entry.name }
      : { id: entry.handle, name: entry.name, description: entry.description };
  }

  place(spaceId: string): string {
    return this.#places.get(spaceId) ?? "a new place";
  }

  /** The engine id of the thing the player's words name among `ids`, if any. */
  resolve(words: string, ids: readonly string[]): string | undefined {
    const known = ids.map((id) => ({ id, label: this.label(id) }));
    return (
      known.find(({ label }) => label.id === words || label.id === slug(words))?.id ??
      known.find(({ label }) => slug(label.name) === slug(words))?.id
    );
  }
}

interface Game {
  readonly names: Names;
  readonly guestToken?: string;
  /** The engine's last answer and a hash of the token it answered; only that token may read it again. */
  last?: { readonly answer: PrivateGameAnswer; readonly by: string };
}

/** A one-way hash of a token, so a cached answer is keyed to its token without keeping the token. */
function tokenKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The cached answer, only for the token that fetched it. */
function cached(game: Game, token: string): PrivateGameAnswer | undefined {
  return game.last !== undefined && game.last.by === tokenKey(token) ? game.last.answer : undefined;
}

const UNKNOWN_GAME = "No game with that id is open on this server.";

/**
 * A guest game's token lives only in the server that started it and is never written anywhere, so a guest
 * game ends when the MCP server restarts (owner's decision of 2026-12-19): its id, sent with no token to a
 * server that does not hold the game, gets this fixed answer.
 */
const GUEST_GAME_ENDED: View = {
  outcome: "ended",
  code: "guest-game-ended",
  message: "That guest game ended when the server restarted. Start a new game to play again.",
  reason: "That guest game ended when the server restarted. Start a new game to play again.",
};

function failure(code: string, reason: string, facts?: View["facts"]): View {
  return facts === undefined
    ? { outcome: "impossible", message: reason, code, reason }
    : { outcome: "impossible", message: reason, code, reason, facts };
}

/** The view of an engine error: a fixed code and sentence, never the engine's text or a token. */
function refused(error: unknown): View {
  if (!(error instanceof ApiRefusal)) throw error;
  if (error.status === 404) return failure("unknown-game", UNKNOWN_GAME);
  if (error.status === 401 || error.status === 403) {
    return failure("not-allowed", "The world does not let this player play that game.");
  }
  return failure("world-unavailable", "The world did not answer; try again.");
}

function thingIds(answer: PrivateGameAnswer): string[] {
  const room = answer.look.ok ? answer.look.entities.map((entity) => entity.id) : [];
  return [...room, ...answer.inventory, ...(answer.found ?? []).map((thing) => thing.id)];
}

function unchanged(before: PrivateGameAnswer, after: PrivateGameAnswer): boolean {
  const place = (answer: PrivateGameAnswer) =>
    JSON.stringify(answer.look.ok ? [answer.look.spaceId, answer.look.entities] : answer.look.code);
  return (
    place(before) === place(after) &&
    JSON.stringify(before.inventory) === JSON.stringify(after.inventory) &&
    (after.sounds ?? []).length === 0 &&
    (after.changes ?? []).length === 0 &&
    (after.found ?? []).length === 0
  );
}

type Action = Exclude<
  Command,
  { kind: "look" | "inventory" | "why" | "examine" | "clarify" | "unknown" }
>;

export class Games {
  readonly #client: PrivateGameClient;
  readonly #games = new Map<string, Game>();

  constructor(origin: string, fetch?: typeof globalThis.fetch) {
    this.#client = new PrivateGameClient(origin, fetch);
  }

  /** Starts a game: as the player when a token is given, else as a new guest. */
  async start(playerToken?: string, trace?: TraceOptions): Promise<Rendered> {
    try {
      const started = await this.#client.start(playerToken, trace);
      const { answer } = started;
      const guestToken = playerToken === undefined ? started.token : undefined;
      const by = playerToken ?? guestToken;
      const last = by === undefined ? undefined : { answer, by: tokenKey(by) };
      const game: Game = {
        names: new Names(),
        ...(guestToken === undefined ? {} : { guestToken }),
        ...(last === undefined ? {} : { last }),
      };
      this.#games.set(answer.gameId, game);
      return this.#view(game, answer, {
        outcome: "done",
        message: "A new game begins. Pass this game id to every later call.",
        gameId: answer.gameId,
      });
    } catch (error) {
      return render(refused(error));
    }
  }

  /** Plays one typed command. */
  act(gameId: string, text: string, playerToken?: string, trace?: TraceOptions): Promise<Rendered> {
    return this.#with(gameId, playerToken, async (game, token) => {
      const command = parseCommand(text);
      // A cached answer serves only the token that fetched it; any other token asks the world first.
      const last = cached(game, token) ?? (await this.#current(game, gameId, token, trace));
      switch (command.kind) {
        case "unknown":
          return this.#view(game, last, {
            outcome: "not-understood",
            message: `I didn't understand "${command.words}"; I recognised: ${
              command.recognised.length === 0 ? "nothing" : command.recognised.join(", ")
            }.`,
            recognised: command.recognised,
          });
        case "clarify":
          return this.#view(game, last, {
            outcome: "needs-clarification",
            message: command.question,
          });
        case "look":
          return this.#view(game, await this.#current(game, gameId, token, trace), {
            outcome: "done",
            message: "You look around.",
          });
        case "inventory":
          return this.#view(game, await this.#current(game, gameId, token, trace), {
            outcome: "done",
            message: "You check what you carry.",
          });
        case "why":
          return this.#why(game, gameId, token, trace);
        case "examine": {
          const id = game.names.resolve(command.object, thingIds(last));
          if (id === undefined) {
            const reason = `You perceive no ${command.object} here.`;
            return this.#view(game, last, {
              outcome: "impossible",
              message: reason,
              code: "not-here",
              reason,
            });
          }
          const label = game.names.label(id);
          return this.#view(game, last, {
            outcome: "done",
            message:
              label.description === undefined
                ? `You see nothing more about the ${label.id}.`
                : `${label.name}: ${label.description}`,
          });
        }
        default:
          return this.#act(game, gameId, token, last, command, trace);
      }
    });
  }

  /** The current state; advances nothing. */
  state(gameId: string, playerToken?: string, trace?: TraceOptions): Promise<Rendered> {
    return this.#with(gameId, playerToken, async (game, token) =>
      this.#view(game, await this.#current(game, gameId, token, trace), {
        outcome: "done",
        message: "Here is where things stand.",
      }),
    );
  }

  /** The last refusal and the score's points; advances nothing. */
  why(gameId: string, playerToken?: string, trace?: TraceOptions): Promise<Rendered> {
    return this.#with(gameId, playerToken, (game, token) => this.#why(game, gameId, token, trace));
  }

  /** The whole picture for a player who lost it: the state and every accepted action; advances nothing. */
  recap(gameId: string, playerToken?: string, trace?: TraceOptions): Promise<Rendered> {
    return this.#with(gameId, playerToken, async (game, token) => {
      const [answer, journal] = await Promise.all([
        this.#current(game, gameId, token, trace),
        this.#client.journal(gameId, token, trace),
      ]);
      return this.#view(game, answer, {
        outcome: "done",
        message: `Recap of this game: ${
          answer.outcome === "won" ? "you have won" : "you are playing"
        }, turn ${answer.turn}, score ${answer.score}.`,
        recap: { actions: this.#journal(game.names, journal), omitted: 0 },
      });
    });
  }

  async #with(
    gameId: string,
    playerToken: string | undefined,
    run: (game: Game, token: string) => Promise<Rendered>,
  ): Promise<Rendered> {
    const known = this.#games.get(gameId);
    const token = playerToken ?? known?.guestToken;
    if (token === undefined) return render(GUEST_GAME_ENDED);
    const game = known ?? { names: new Names() };
    try {
      const rendered = await run(game, token);
      this.#games.set(gameId, game);
      return rendered;
    } catch (error) {
      return render(refused(error));
    }
  }

  async #current(
    game: Game,
    gameId: string,
    token: string,
    trace?: TraceOptions,
  ): Promise<PrivateGameAnswer> {
    const answer = await this.#client.current(gameId, token, trace);
    game.last = { answer, by: tokenKey(token) };
    game.names.see(answer);
    return answer;
  }

  #view(game: Game, answer: PrivateGameAnswer, view: Omit<View, "facts">): Rendered {
    game.names.see(answer);
    return render({ ...view, facts: factsOf(answer, (id) => game.names.label(id)) });
  }

  async #act(
    game: Game,
    gameId: string,
    token: string,
    last: PrivateGameAnswer,
    command: Action,
    trace?: TraceOptions,
  ): Promise<Rendered> {
    const { names } = game;
    const ids = thingIds(last);
    const id = (words: string) => names.resolve(words, ids) ?? words;
    const called = (engineId: string) =>
      engineId === "" ? engineId : ids.includes(engineId) ? names.label(engineId).id : engineId;
    let action: PrivateGameAction;
    let done: string;
    switch (command.kind) {
      case "move": {
        const exits = last.look.ok ? last.look.exits : [];
        const exit =
          exits.find((candidate) => candidate.name === command.exit)?.name ??
          exits.find(
            (candidate) =>
              candidate.destination !== undefined &&
              slug(candidate.destination) === slug(command.exit),
          )?.name ??
          command.exit;
        action = { kind: "move", exit };
        done = `You go ${exit}.`;
        break;
      }
      case "take":
      case "drop": {
        const objectId = id(command.object);
        action = { kind: command.kind, objectId };
        done = `You ${command.kind} the ${called(objectId)}.`;
        break;
      }
      case "put": {
        const objectId = id(command.object);
        const containerId = id(command.container);
        action = { kind: "put", objectId, containerId };
        done = `You put the ${called(objectId)} ${command.preposition} the ${called(containerId)}.`;
        break;
      }
      case "use": {
        const toolId = id(command.tool);
        const targetId = id(command.target);
        action = { kind: "use", toolId, targetId, use: command.use };
        done = `You ${command.use} the ${called(targetId)} with the ${called(toolId)}.`;
        break;
      }
      case "light":
      case "put-out": {
        const target = id(command.object);
        action = { kind: command.kind, target };
        done = `You ${command.kind === "light" ? "light" : "put out"} the ${called(target)}.`;
        break;
      }
      case "listen":
        action = { kind: "listen" };
        done = "You listen.";
        break;
      case "touch":
        action = { kind: "touch" };
        done = "You reach out and touch what is around you.";
        break;
      default:
        throw new TypeError(`Unhandled command ${(command satisfies never as Command).kind}`);
    }
    const answer = await this.#client.act(gameId, token, action, trace);
    game.last = { answer, by: tokenKey(token) };
    const { refusal } = answer;
    if (refusal !== undefined) {
      const code = playerCode(refusal.code);
      const outcome: Outcome = code === "won" || code === "turn-limit" ? "ended" : "impossible";
      return this.#view(game, answer, {
        outcome,
        message: refusal.reason,
        code,
        reason: refusal.reason,
      });
    }
    if (answer.outcome === "won") {
      return this.#view(game, answer, {
        outcome: "ended",
        message: `${done} You have won.`,
        code: "won",
      });
    }
    if (unchanged(last, answer)) {
      return this.#view(game, answer, {
        outcome: "no-effect",
        message: `${done} Nothing happens.`,
      });
    }
    return this.#view(game, answer, { outcome: "done", message: done });
  }

  async #why(game: Game, gameId: string, token: string, trace?: TraceOptions): Promise<Rendered> {
    const [answer, why, score] = await Promise.all([
      this.#current(game, gameId, token, trace),
      this.#client.why(gameId, token, trace),
      this.#client.whyScore(gameId, token, trace),
    ]);
    game.names.see(answer);
    const refusal =
      why.refusal === null
        ? null
        : {
            code: playerCode(why.refusal.code),
            reason: why.refusal.reason,
            ...(why.refusal.rule === undefined ? {} : { rule: why.refusal.rule }),
          };
    return this.#view(game, answer, {
      outcome: "done",
      message:
        refusal === null
          ? "Nothing has been refused since your last action."
          : refusal.rule === undefined
            ? `Last refused: ${refusal.reason} (${refusal.code}).`
            : `Last refused: ${refusal.reason} (${refusal.code}; rule: ${refusal.rule}).`,
      why: { refusal, score: answer.score, points: this.#points(game.names, score) },
    });
  }

  #points(names: Names, score: PrivateGameWhyScore): string[] {
    const called = (id: string) => names.label(id).id;
    // The client types every event as {kind}; only points with an id carry the other fields.
    return score.points.map(({ event }) => {
      switch (event.kind) {
        case "sensed":
          if (!("sense" in event && typeof event.sense === "string")) return "sense something";
          return event.sense === "extinguish" ? "put out" : event.sense;
        case "moved":
          return "spaceId" in event && typeof event.spaceId === "string"
            ? `reach ${names.place(event.spaceId)}`
            : "reach a new place";
        case "pickup":
          return "objectId" in event && typeof event.objectId === "string"
            ? `take ${called(event.objectId)}`
            : "take something";
        case "drop":
          return "objectId" in event && typeof event.objectId === "string"
            ? `drop ${called(event.objectId)}`
            : "drop something";
        case "put":
          return "objectId" in event &&
            typeof event.objectId === "string" &&
            "containerId" in event &&
            typeof event.containerId === "string"
            ? `put ${called(event.objectId)} in ${called(event.containerId)}`
            : "put something away";
        case "use":
          return "use" in event &&
            typeof event.use === "string" &&
            "targetId" in event &&
            typeof event.targetId === "string"
            ? `${event.use} ${called(event.targetId)}`
            : "use something";
        case "sound-returned":
          return "a sound returned";
        default:
          return "a sound stopped";
      }
    });
  }

  #journal(names: Names, journal: PrivateGameJournal): string[] {
    const called = (id: string) => names.label(id).id;
    const actions: string[] = [];
    for (const entry of journal.journal) {
      if (entry.kind === "undo") actions.push("undo");
      else if (entry.kind === "start-over") actions.push("start over");
      else if (entry.kind === "action") {
        const { action } = entry;
        switch (action.kind) {
          case "move":
            actions.push(`go ${action.exit}`);
            break;
          case "pickup":
            actions.push(`take ${called(action.objectId)}`);
            break;
          case "drop":
            actions.push(`drop ${called(action.objectId)}`);
            break;
          case "put":
            actions.push(`put ${called(action.objectId)} in ${called(action.containerId)}`);
            break;
          case "use":
            actions.push(
              `use ${called(action.toolId)} on ${called(action.targetId)} to ${action.use}`,
            );
            break;
          case "light":
            actions.push(`light ${called(action.target)}`);
            break;
          case "extinguish":
            actions.push(`put out ${called(action.target)}`);
            break;
          case "listen":
          case "touch":
            actions.push(action.kind);
            break;
        }
      }
    }
    return actions;
  }
}
