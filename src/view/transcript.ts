import type { Answer } from "./bridge.ts";
import type { LiveEvent } from "./live.ts";

export type Entry =
  | { readonly kind: "answer"; readonly command: string; readonly answer: Answer }
  | { readonly kind: "event"; readonly event: LiveEvent }
  | { readonly kind: "note"; readonly lines: readonly string[] };

export type Detail = "brief" | "full";

const CATEGORY_LABEL: Record<LiveEvent["category"], string> = {
  "speech-to-me": "To you",
  nearby: "Nearby",
  ambient: "Around you",
  system: "World",
};

function sentenceEnd(text: string): string {
  const trimmed = text.trim();
  return /[.!?…"”]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The first sentence of a text. */
export function firstSentence(text: string): string {
  const match = /^.*?[.!?…](?=\s|$)/su.exec(text.trim());
  return (match ? match[0] : text).trim();
}

function listed(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** What changed with an answer, one sentence each. */
function changes(answer: Answer): string[] {
  const since = answer.since;
  if (!since) return [];
  const lines = [...since.changes, ...since.sounds].map(sentenceEnd);
  if (since.found.length) lines.push(`You find ${listed(since.found.map((t) => t.name))}.`);
  return lines;
}

/** The answer's text: its first sentence plus changes when brief, all of it when full. */
export function answerLines(answer: Answer, detail: Detail): string[] {
  const lines: string[] = [];
  if (detail === "brief") {
    lines.push(firstSentence(answer.message));
  } else {
    lines.push(answer.message.trim());
    if (answer.place && "name" in answer.place)
      lines.push(sentenceEnd(`${answer.place.name}: ${answer.place.description}`));
  }
  return [...lines.filter((line) => line !== ""), ...changes(answer)];
}

/** One entry as plain sentences, for sharing and for the chat's model context. */
export function plainText(entry: Entry, detail: Detail): string {
  switch (entry.kind) {
    case "answer":
      return [`You: ${entry.command}.`, ...answerLines(entry.answer, detail)].join(" ");
    case "event":
      return entry.event.text;
    case "note":
      return entry.lines.join(" ");
  }
}

function paragraph(text: string, className?: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.textContent = text;
  if (className) p.className = className;
  return p;
}

/** The one transcript: entries appended whole, kept for "describe again", with an "N new" marker when scrolled up. */
export class Transcript {
  readonly #list: HTMLOListElement;
  readonly #log: HTMLElement;
  readonly #marker: HTMLButtonElement;
  readonly #past: Entry[] = [];
  #unseen = 0;
  screenReader = false;

  constructor(log: HTMLElement, marker: HTMLButtonElement) {
    this.#log = log;
    const list = log.querySelector("ol");
    if (!list) throw new Error("The transcript needs a list.");
    this.#list = list;
    this.#marker = marker;
    log.addEventListener("scroll", () => {
      if (this.#atBottom()) this.#clearMarker();
    });
    marker.addEventListener("click", () => this.scrollToEnd());
  }

  /** The n-th most recent answer or live event (1 = the latest). */
  past(n = 1): Entry | undefined {
    return this.#past.at(-n);
  }

  /** The most recent answer. */
  lastAnswer(): Extract<Entry, { kind: "answer" }> | undefined {
    for (let i = this.#past.length - 1; i >= 0; i--) {
      const entry = this.#past[i];
      if (entry?.kind === "answer") return entry;
    }
    return undefined;
  }

  add(entry: Entry, detail: Detail = "brief", again = false): void {
    if (entry.kind !== "note" && !again) this.#past.push(entry);
    const atBottom = this.#atBottom();
    this.#list.append(this.#render(entry, detail, again));
    if (atBottom) {
      this.scrollToEnd();
    } else {
      this.#unseen += 1;
      this.#marker.textContent = `${this.#unseen} new`;
      this.#marker.hidden = false;
    }
  }

  note(...lines: string[]): void {
    this.add({ kind: "note", lines });
  }

  scrollToEnd(): void {
    this.#log.scrollTop = this.#log.scrollHeight;
    this.#clearMarker();
  }

  #clearMarker(): void {
    this.#unseen = 0;
    this.#marker.hidden = true;
  }

  #atBottom(): boolean {
    const log = this.#log;
    return log.scrollHeight - log.scrollTop - log.clientHeight < 8;
  }

  #render(entry: Entry, detail: Detail, again: boolean): HTMLLIElement {
    const item = document.createElement("li");
    item.className = `entry ${entry.kind}`;
    if (again) item.classList.add("again");
    if (this.screenReader) {
      const lead = again ? "Again: " : "";
      item.append(paragraph(`${lead}${this.#sentences(entry, detail)}`));
      return item;
    }
    if (again) item.append(paragraph("Again", "label"));
    switch (entry.kind) {
      case "answer": {
        item.append(paragraph(`› ${entry.command}`, "you"));
        if (entry.answer.outcome !== "done") item.classList.add(entry.answer.outcome);
        const [first, ...rest] = answerLines(entry.answer, detail);
        if (first) item.append(paragraph(first));
        if (rest.length) {
          const list = document.createElement("ul");
          for (const line of rest) {
            const li = document.createElement("li");
            li.textContent = line;
            list.append(li);
          }
          item.append(list);
        }
        break;
      }
      case "event": {
        item.classList.add(entry.event.category);
        if (entry.event.urgent) item.classList.add("urgent");
        item.append(paragraph(CATEGORY_LABEL[entry.event.category], "label"));
        item.append(paragraph(entry.event.text));
        break;
      }
      case "note":
        for (const line of entry.lines) item.append(paragraph(line));
        break;
    }
    return item;
  }

  #sentences(entry: Entry, detail: Detail): string {
    switch (entry.kind) {
      case "answer":
        return [`You typed: ${entry.command}.`, ...answerLines(entry.answer, detail)].join(" ");
      case "event": {
        const label = CATEGORY_LABEL[entry.event.category];
        return `${label}: ${sentenceEnd(entry.event.text)}`;
      }
      case "note":
        return entry.lines.map(sentenceEnd).join(" ");
    }
  }
}
