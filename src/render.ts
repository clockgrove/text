// Renders the engine's answers as text and structured content. Pure and deterministic: no AI, no clock,
// no randomness; the same view always renders the same text, in the engine's order.
import type { PrivateGameAnswer } from "@clockgrove/client";

export type Outcome =
  | "done"
  | "not-understood"
  | "impossible"
  | "no-effect"
  | "needs-clarification"
  | "ended";

/** A thing as the player sees it: `id` is its per-game handle, never an engine id. */
export interface Label {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export type Place =
  | { readonly name: string; readonly description: string }
  | { readonly code: string; readonly reason: string };

export interface Facts {
  readonly turn: number;
  readonly score: number;
  readonly status: "playing" | "won";
  readonly place: Place;
  readonly exits: readonly { readonly name: string; readonly leadsTo?: string }[];
  readonly things: readonly {
    readonly id: string;
    readonly name: string;
    readonly description: string;
  }[];
  readonly carrying: readonly { readonly id: string; readonly name: string }[];
  readonly since: {
    readonly sounds: readonly string[];
    readonly changes: readonly string[];
    readonly found: readonly { readonly id: string; readonly name: string }[];
  };
}

export interface Why {
  readonly refusal: {
    readonly code: string;
    readonly reason: string;
    readonly rule?: string;
  } | null;
  readonly score: number;
  readonly points: readonly string[];
}

export interface Recap {
  readonly actions: readonly string[];
  readonly omitted: number;
}

export interface View {
  readonly outcome: Outcome;
  readonly message: string;
  readonly code?: string;
  readonly reason?: string;
  readonly gameId?: string;
  readonly recognised?: readonly string[];
  readonly facts?: Facts;
  readonly why?: Why;
  readonly recap?: Recap;
}

export type Structured = Omit<View, "facts"> & Partial<Facts>;

export interface Rendered {
  readonly text: string;
  readonly structured: Structured;
}

/** The most text an answer may carry: 400 tokens counted as ceil(characters / 3). */
export const MAX_CHARACTERS = 1200;

const RENAMED: Readonly<Record<string, string>> = {
  "not-held": "not-carried",
  unavailable: "not-here",
  "unknown-target": "not-here",
  "entry-denied": "blocked",
};

/** The code the player sees for an engine refusal code. */
export function playerCode(code: string): string {
  return RENAMED[code] ?? code;
}

/** The facts of an engine answer, with every thing named by `label`. */
export function factsOf(answer: PrivateGameAnswer, label: (id: string) => Label): Facts {
  const { look } = answer;
  const place: Place = look.ok
    ? { name: look.name, description: look.description }
    : { code: playerCode(look.code), reason: look.reason };
  const named = (id: string) => {
    const { id: handle, name } = label(id);
    return { id: handle, name };
  };
  return {
    turn: answer.turn,
    score: answer.score,
    status: answer.outcome,
    place,
    exits: look.ok
      ? look.exits.map((exit) =>
          exit.destination === undefined
            ? { name: exit.name }
            : { name: exit.name, leadsTo: exit.destination },
        )
      : [],
    things: look.ok
      ? look.entities.map((entity) => ({ ...named(entity.id), description: entity.description }))
      : [],
    carrying: answer.inventory.map(named),
    since: {
      sounds: answer.sounds ?? [],
      changes: (answer.changes ?? []).map((change) => change.text),
      found: (answer.found ?? []).map((thing) => named(thing.id)),
    },
  };
}

interface Fit {
  readonly thingDescriptions: boolean;
  readonly placeDescription: boolean;
  readonly listMax: number;
  readonly recapFrom: number;
}

function list<T>(
  items: readonly T[],
  max: number,
  show: (item: T) => string,
  glue: string,
): string {
  const shown = items.slice(0, max).map(show);
  if (items.length > max) shown.push(`… and ${items.length - max} more`);
  return shown.join(glue);
}

function sentence(text: string): string {
  return /[.!?…]$/u.test(text) ? text : `${text}.`;
}

/** The handle, with the name beside it when the handle alone does not say it. */
function shown(thing: { readonly id: string; readonly name: string }): string {
  return thing.name.toLowerCase() === thing.id ? thing.id : `${thing.id} (${thing.name})`;
}

function factLines(facts: Facts, fit: Fit): string[] {
  const lines: string[] = [];
  const { place, since } = facts;
  if ("name" in place) {
    lines.push(
      fit.placeDescription && place.description !== ""
        ? `Place: ${place.name} — ${sentence(place.description)}`
        : `Place: ${sentence(place.name)}`,
    );
  } else {
    lines.push(`Place: unknown — ${sentence(place.reason)} (${place.code})`);
  }
  lines.push(
    facts.exits.length === 0
      ? "Exits: none."
      : `Exits: ${list(facts.exits, fit.listMax, (exit) => (exit.leadsTo === undefined ? exit.name : `${exit.name} (${exit.leadsTo})`), ", ")}.`,
  );
  if (facts.things.length > 0) {
    const thing = (item: Facts["things"][number]) =>
      fit.thingDescriptions && item.description !== ""
        ? `${shown(item)} — ${sentence(item.description)}`
        : shown(item);
    lines.push(`You see: ${sentence(list(facts.things, fit.listMax, thing, "; "))}`);
  }
  lines.push(
    facts.carrying.length === 0
      ? "You carry nothing."
      : `You carry: ${list(facts.carrying, fit.listMax, shown, ", ")}.`,
  );
  const perceived = [
    ...since.sounds.map((sound) => `you hear: ${sound}`),
    ...since.changes,
    ...since.found.map((thing) => `you find ${shown(thing)}`),
  ];
  if (perceived.length > 0) {
    lines.push(
      `Since your last action: ${sentence(list(perceived, fit.listMax, (item) => item, "; "))}`,
    );
  }
  return lines;
}

function compose(view: View, fit: Fit): { text: string; recap?: Recap } {
  const lines = [view.message];
  if (view.gameId !== undefined) lines.push(`Game id: ${view.gameId}`);
  if (view.why !== undefined) {
    const { score, points } = view.why;
    lines.push(
      points.length === 0
        ? `Score ${score}: no points yet.`
        : `Score ${score}, from: ${list(points, fit.listMax, (point) => point, "; ")}.`,
    );
  }
  let recap: Recap | undefined;
  if (view.recap !== undefined) {
    const actions = view.recap.actions.slice(fit.recapFrom);
    const omitted = view.recap.omitted + fit.recapFrom;
    recap = { actions, omitted };
    const left = omitted === 0 ? "" : ` (${omitted} earlier left out)`;
    lines.push(
      actions.length === 0
        ? `Your actions so far${left}: none.`
        : `Your actions so far${left}: ${actions.join("; ")}.`,
    );
  }
  if (view.facts !== undefined) {
    lines.push(...factLines(view.facts, fit));
    const { turn, score, status } = view.facts;
    lines.push(`Turn ${turn}, score ${score}${status === "won" ? ", game won" : ""}.`);
  }
  lines.push(`Outcome: ${view.outcome}${view.code === undefined ? "" : ` (${view.code})`}.`);
  return recap === undefined ? { text: lines.join("\n") } : { text: lines.join("\n"), recap };
}

/** The fits to try, in the fixed order of what goes first: old recap entries, thing descriptions, the place description, then list items. */
function* fits(view: View): Generator<Fit> {
  const recapLength = view.recap?.actions.length ?? 0;
  const longest = Math.max(
    view.why?.points.length ?? 0,
    ...(view.facts === undefined
      ? [0]
      : [
          view.facts.exits.length,
          view.facts.things.length,
          view.facts.carrying.length,
          view.facts.since.sounds.length +
            view.facts.since.changes.length +
            view.facts.since.found.length,
        ]),
  );
  for (let from = 0; from <= recapLength; from++) {
    yield { thingDescriptions: true, placeDescription: true, listMax: longest, recapFrom: from };
  }
  yield {
    thingDescriptions: false,
    placeDescription: true,
    listMax: longest,
    recapFrom: recapLength,
  };
  for (let max = longest; max >= 0; max--) {
    yield {
      thingDescriptions: false,
      placeDescription: false,
      listMax: max,
      recapFrom: recapLength,
    };
  }
}

/** Renders a view as at most 400 tokens of text, with the same facts as structured content. */
export function render(view: View): Rendered {
  let composed = compose(view, {
    thingDescriptions: true,
    placeDescription: true,
    listMax: 0,
    recapFrom: 0,
  });
  for (const fit of fits(view)) {
    composed = compose(view, fit);
    if (composed.text.length <= MAX_CHARACTERS) break;
  }
  const text =
    composed.text.length <= MAX_CHARACTERS
      ? composed.text
      : `${composed.text.slice(0, MAX_CHARACTERS - 1)}…`;
  const { facts, ...rest } = view;
  const structured: Structured = {
    ...rest,
    ...(composed.recap === undefined ? {} : { recap: composed.recap }),
    ...facts,
  };
  return { text, structured };
}
