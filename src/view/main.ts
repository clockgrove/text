import { type Answer, appBridge, type Bridge, insideHost, pageBridge } from "./bridge.ts";
import {
  connectLive,
  type Live,
  type LiveCategory,
  type LiveEvent,
  type LiveStatus,
} from "./live.ts";
import { answerLines, type Detail, plainText, Transcript } from "./transcript.ts";

const SEND_DELAY_MS = 1500;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found as T;
}

const ui = {
  signin: element<HTMLFormElement>("signin"),
  token: element<HTMLInputElement>("token"),
  signinError: element<HTMLParagraphElement>("signin-error"),
  starting: element<HTMLParagraphElement>("starting"),
  game: element<HTMLDivElement>("game"),
  status: element<HTMLParagraphElement>("status"),
  reconnect: element<HTMLButtonElement>("reconnect"),
  transcript: element<HTMLElement>("transcript"),
  marker: element<HTMLButtonElement>("new-marker"),
  pending: element<HTMLParagraphElement>("pending"),
  pendingText: element<HTMLSpanElement>("pending-text"),
  cancel: element<HTMLButtonElement>("cancel"),
  form: element<HTMLFormElement>("command-form"),
  command: element<HTMLInputElement>("command"),
  more: element<HTMLButtonElement>("more"),
  share: element<HTMLButtonElement>("share"),
  panel: element<HTMLDivElement>("panel-body"),
  alert: element<HTMLDivElement>("alert"),
  mutedCount: element<HTMLParagraphElement>("muted-count"),
};

const CATEGORIES: Record<string, LiveCategory> = {
  "speech to me": "speech-to-me",
  "speech-to-me": "speech-to-me",
  speech: "speech-to-me",
  nearby: "nearby",
  "nearby talk": "nearby",
  ambient: "ambient",
  system: "system",
};
const CATEGORY_NAMES: Record<LiveCategory, string> = {
  "speech-to-me": "speech to me",
  nearby: "nearby talk",
  ambient: "ambient",
  system: "system",
};

const HELP = [
  "Type what you do, such as look, go north or take the lamp; it is sent after a moment, and Escape cancels it.",
  "more or details: the full text of the last answer.",
  "describe again, optionally with a number and shorter or longer: show a past answer or event again.",
  "mute or unmute speech to me, nearby talk, ambient, system or a person's name; mutes lists them.",
  "screen reader on or off: plain sentences in the transcript and the panel.",
  "share: send the last answer to the chat (inside a chat app).",
  "Arrow up in an empty box recalls your last action.",
];

const transcript = new Transcript(ui.transcript, ui.marker);
const mutedCategories = new Set<LiveCategory>();
const mutedPeople = new Set<string>();
let bridge: Bridge | undefined;
let gameId: string | undefined;
let latest: Answer | undefined;
let live: Live | undefined;
let lastAction = "";
let pending: { text: string; timer: ReturnType<typeof setTimeout> } | undefined;
let queue: Promise<void> = Promise.resolve();

function announce(text: string): void {
  ui.alert.textContent = "";
  setTimeout(() => {
    ui.alert.textContent = text;
  }, 50);
}

function focusInput(): void {
  ui.command.focus();
}

// ---- Panel ----

function listed(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function renderPanel(): void {
  const answer = latest;
  const body = document.createElement("div");
  if (!answer) {
    ui.panel.replaceChildren(body);
    return;
  }
  const place = answer.place && "name" in answer.place ? answer.place : undefined;
  const exits = (answer.exits ?? []).map((exit) => exit.name);
  const things = (answer.things ?? []).map((thing) => thing.name);
  const carrying = (answer.carrying ?? []).map((thing) => thing.name);
  const score = answer.score === undefined ? "" : `Score ${answer.score}`;
  const turn = answer.turn === undefined ? "" : `turn ${answer.turn}`;
  const scoreLine = [score, turn].filter(Boolean).join(", ");

  if (transcript.screenReader) {
    const sentences: string[] = [];
    if (place) sentences.push(`You are in ${place.name}. ${place.description}`);
    sentences.push(exits.length ? `Exits: ${listed(exits)}.` : "No exits are known.");
    sentences.push(things.length ? `Here: ${listed(things)}.` : "Nothing is here.");
    sentences.push(carrying.length ? `You carry ${listed(carrying)}.` : "You carry nothing.");
    if (scoreLine) sentences.push(`${scoreLine}.`);
    const p = document.createElement("p");
    p.textContent = sentences.join(" ");
    body.append(p);
    ui.panel.replaceChildren(body);
    return;
  }

  const section = (title: string, content: HTMLElement): void => {
    const h = document.createElement("h3");
    h.textContent = title;
    body.append(h, content);
  };
  const para = (text: string): HTMLParagraphElement => {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  };
  const list = (items: readonly string[], empty: string): HTMLElement => {
    if (!items.length) return para(empty);
    const ul = document.createElement("ul");
    for (const item of items) {
      const li = document.createElement("li");
      li.textContent = item;
      ul.append(li);
    }
    return ul;
  };
  if (place) {
    const block = document.createElement("div");
    const name = para(place.name);
    name.className = "place-name";
    block.append(name, para(place.description));
    section("Place", block);
  }
  section("Exits", list(exits, "None known."));
  section("Here", list(things, "Nothing."));
  section("Carrying", list(carrying, "Nothing."));
  if (scoreLine) section("Score and turn", para(scoreLine));
  ui.panel.replaceChildren(body);
}

function merge(answer: Answer): void {
  const previous = latest;
  const { since: _stale, ...kept } = previous ?? answer;
  latest = { ...kept, ...answer };
  if (answer.gameId) gameId = answer.gameId;
  renderPanel();
}

/** A short plain summary of what the player now sees, for the chat's model context. */
function summary(answer: Answer): string {
  const state = latest ?? answer;
  const parts = [answerLines(answer, "full").join(" ")];
  if (state.place && "name" in state.place) parts.push(`Place: ${state.place.name}.`);
  if (state.exits?.length) parts.push(`Exits: ${listed(state.exits.map((e) => e.name))}.`);
  if (state.things?.length) parts.push(`Here: ${listed(state.things.map((t) => t.name))}.`);
  if (state.carrying?.length) parts.push(`Carrying: ${listed(state.carrying.map((t) => t.name))}.`);
  if (state.score !== undefined) parts.push(`Score ${state.score}, turn ${state.turn ?? 0}.`);
  return parts.join(" ");
}

function showAnswer(command: string, answer: Answer): void {
  merge(answer);
  transcript.add({ kind: "answer", command, answer });
  if (answer.outcome === "ended" || answer.outcome === "impossible") announce(answer.message);
  void bridge?.seen?.(summary(answer)).catch(() => undefined);
}

// ---- Live feed ----

function statusText(status: LiveStatus): string {
  switch (status.kind) {
    case "connecting":
      return "Connecting…";
    case "live":
      return status.caughtUp > 0 ? `Back: ${status.caughtUp} events caught up.` : "Live";
    case "lost":
      return "Connection lost; catching up when it returns.";
    case "unavailable":
      return `Live feed unavailable: ${status.reason}`;
  }
}

function onStatus(status: LiveStatus): void {
  ui.status.textContent = statusText(status);
  ui.reconnect.hidden = status.kind !== "lost" && status.kind !== "unavailable";
}

function muted(event: LiveEvent): boolean {
  if (mutedCategories.has(event.category)) return true;
  return event.person !== undefined && mutedPeople.has(event.person.toLowerCase());
}

let hidden = 0;

function onEvent(event: LiveEvent): void {
  if (muted(event)) {
    hidden += 1;
    ui.mutedCount.textContent = `${hidden} hidden`;
    return;
  }
  transcript.add({ kind: "event", event });
  if (event.urgent) announce(event.text);
}

async function startLive(): Promise<void> {
  if (!bridge) return;
  try {
    const session = await bridge.session();
    if (!session.player) {
      ui.status.textContent =
        "No live feed for guests: sign in with a player token to see live events.";
      ui.reconnect.hidden = true;
      return;
    }
    if (session.scope === null) {
      onStatus({ kind: "unavailable", reason: "This sign-in has no place in a world to watch." });
      return;
    }
    const scope = session.scope;
    const source = bridge;
    live = connectLive({
      origin: session.origin,
      scope,
      ticket: (at) => source.ticket(at),
      onEvent,
      onStatus,
    });
  } catch {
    onStatus({ kind: "unavailable", reason: "The world could not be reached." });
  }
}

// ---- View commands ----

function syncMuteBoxes(): void {
  for (const [category] of Object.entries(CATEGORY_NAMES) as [LiveCategory, string][]) {
    element<HTMLInputElement>(`mute-${category}`).checked = mutedCategories.has(category);
  }
}

function setMute(target: string, on: boolean): string {
  const category = CATEGORIES[target.toLowerCase()];
  if (category) {
    if (on) mutedCategories.add(category);
    else mutedCategories.delete(category);
    syncMuteBoxes();
    return `${on ? "Muted" : "Unmuted"} ${CATEGORY_NAMES[category]}.`;
  }
  if (on) mutedPeople.add(target.toLowerCase());
  else mutedPeople.delete(target.toLowerCase());
  return `${on ? "Muted" : "Unmuted"} ${target}.`;
}

function mutesText(): string {
  const all = [...[...mutedCategories].map((category) => CATEGORY_NAMES[category]), ...mutedPeople];
  return all.length ? `Muted: ${listed(all)}.` : "Nothing is muted.";
}

function showMore(): void {
  const last = transcript.lastAnswer();
  if (last) transcript.add(last, "full", true);
  else transcript.note("There is no answer yet to show in full.");
}

async function share(): Promise<void> {
  const last = transcript.lastAnswer();
  if (!bridge?.share) {
    transcript.note("Sharing works when you play inside a chat app.");
    return;
  }
  if (!last) {
    transcript.note("There is nothing to share yet.");
    return;
  }
  try {
    await bridge.share(plainText(last, "full"));
    transcript.note("Shared to the chat.");
  } catch {
    transcript.note("The chat did not take the message.");
  }
}

/** Runs a command the view handles itself; false when the command is for the game. */
function viewCommand(text: string): boolean {
  const command = text.trim().replace(/\s+/g, " ");
  const lower = command.toLowerCase();
  if (lower === "more" || lower === "details") {
    showMore();
    return true;
  }
  const again = /^describe again(?: (\d+))?(?: (shorter|longer))?$/.exec(lower);
  if (again) {
    const entry = transcript.past(again[1] ? Number(again[1]) : 1);
    const detail: Detail = again[2] === "longer" ? "full" : "brief";
    if (entry) transcript.add(entry, detail, true);
    else transcript.note("There is nothing that far back to describe again.");
    return true;
  }
  const mute = /^(mute|unmute) (.+)$/i.exec(command);
  if (mute?.[1] && mute[2]) {
    transcript.note(setMute(mute[2], mute[1].toLowerCase() === "mute"));
    return true;
  }
  if (lower === "mutes") {
    transcript.note(mutesText());
    return true;
  }
  const reader = /^screen reader (on|off)$/.exec(lower);
  if (reader) {
    transcript.screenReader = reader[1] === "on";
    renderPanel();
    transcript.note(`Screen-reader mode ${transcript.screenReader ? "on" : "off"}.`);
    return true;
  }
  if (lower === "share") {
    void share();
    return true;
  }
  if (lower === "help") {
    transcript.note(...HELP);
    return true;
  }
  return false;
}

// ---- Sending actions ----

function sendToGame(text: string): void {
  queue = queue.then(async () => {
    if (!bridge || !gameId) {
      transcript.note("The game has not started yet.");
      return;
    }
    try {
      showAnswer(text, await bridge.act(gameId, text));
    } catch {
      transcript.note(`“${text}” could not be sent; check the connection and try again.`);
    }
    focusInput();
  });
}

function clearPending(): void {
  if (pending) clearTimeout(pending.timer);
  pending = undefined;
  ui.pending.hidden = true;
}

function flushPending(): void {
  if (!pending) return;
  const { text } = pending;
  clearPending();
  sendToGame(text);
}

function cancelPending(): void {
  if (!pending) return;
  const { text } = pending;
  clearPending();
  ui.command.value = text;
  focusInput();
}

function submit(): void {
  const text = ui.command.value.trim();
  if (text === "") return;
  ui.command.value = "";
  if (viewCommand(text)) {
    focusInput();
    return;
  }
  flushPending();
  lastAction = text;
  pending = { text, timer: setTimeout(flushPending, SEND_DELAY_MS) };
  ui.pendingText.textContent = `Sending “${text}” — Escape to cancel`;
  ui.pending.hidden = false;
  focusInput();
}

// ---- Wiring ----

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  submit();
});
ui.command.addEventListener("keydown", (event) => {
  if (event.key === "ArrowUp" && ui.command.value === "" && lastAction !== "") {
    event.preventDefault();
    ui.command.value = lastAction;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && pending) {
    event.preventDefault();
    cancelPending();
  }
});
ui.cancel.addEventListener("click", cancelPending);
ui.more.addEventListener("click", () => {
  showMore();
  focusInput();
});
ui.share.addEventListener("click", () => {
  void share();
  focusInput();
});
ui.marker.addEventListener("click", focusInput);
ui.reconnect.addEventListener("click", () => {
  if (live) live.reconnect();
  else void startLive();
  focusInput();
});
for (const category of Object.keys(CATEGORY_NAMES) as LiveCategory[]) {
  const box = element<HTMLInputElement>(`mute-${category}`);
  box.addEventListener("click", (event) => {
    transcript.note(setMute(CATEGORY_NAMES[category], box.checked));
    // Keyboard users stay in the checkbox group; a pointer click returns to the input.
    if (event.detail > 0) focusInput();
  });
}

async function begin(chosen: Bridge): Promise<void> {
  bridge = chosen;
  ui.share.hidden = chosen.share === undefined;
  chosen.onAnswer = (answer) => showAnswer("(from the chat)", answer);
  const first = await chosen.start();
  ui.signin.hidden = true;
  ui.starting.hidden = true;
  ui.game.hidden = false;
  showAnswer("start", first);
  focusInput();
  await startLive();
}

if (insideHost()) {
  ui.starting.hidden = false;
  begin(appBridge()).catch(() => {
    ui.starting.textContent = "The game could not start in this chat. Ask to start a new game.";
  });
} else {
  ui.signin.hidden = false;
  ui.token.focus();
  ui.signin.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = ui.token.value;
    ui.token.value = "";
    ui.signinError.textContent = "";
    begin(pageBridge(value)).catch(() => {
      ui.signinError.textContent = "The game could not start. Check the token and try again.";
      ui.token.focus();
    });
  });
}
