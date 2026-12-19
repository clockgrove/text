import {
  type BrowserScope,
  type ScenePerception,
  type ScenePerceptionGap,
  type ScenePresence,
  SceneProjectionClient,
  type SceneSpaceDescription,
  type SceneStreamStatus,
  type SceneWhoIsHereResult,
  sceneSocket,
  WorldClient,
} from "@clockgrove/client";

export type LiveCategory = "speech-to-me" | "nearby" | "ambient" | "system";

export interface LiveEvent {
  readonly id: string;
  readonly category: LiveCategory;
  readonly person?: string;
  readonly text: string;
  readonly urgent: boolean;
}

export type LiveStatus =
  | { readonly kind: "connecting" }
  | { readonly kind: "live"; readonly caughtUp: number }
  | { readonly kind: "lost" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface Live {
  reconnect(): void;
  close(): void;
}

type Observed = ScenePerception | ScenePerceptionGap | SceneSpaceDescription;

const CATCH_UP_MS = 3_000;

const SPEECH_VERBS = { say: "says", emote: "", whisper: "whispers" } as const;

function sentence(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function listed(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function unavailableReason(status: SceneStreamStatus): string {
  switch (status) {
    case "authorization_lost":
      return "The world no longer accepts this sign-in.";
    case "unsupported_protocol_version":
    case "unsupported_projection_version":
    case "unsupported_client_version":
      return "This view no longer matches the world's version; reload the page.";
    default:
      return "The connection to the world could not be restored.";
  }
}

/** Maps one record of the engine's per-viewer perception feed to a line the view shows. */
function toEvent(record: Observed, names: ReadonlyMap<string, string>, serial: number): LiveEvent {
  if (record.type === "perception_gap") {
    return {
      id: `gap:${serial}`,
      category: "system",
      text: "Some events could not be shown here.",
      urgent: false,
    };
  }
  if (record.type === "space_description") {
    const exits = record.exits.map((exit) => exit.name);
    const parts = [sentence(`${record.name}: ${record.description}`)];
    if (exits.length) parts.push(`Exits: ${listed(exits)}.`);
    return {
      id: `space:${record.spaceId}:${serial}`,
      category: "system",
      text: parts.join(" "),
      urgent: false,
    };
  }
  const id = `perception:${record.cursor}`;
  const description = sentence(record.description);
  if (record.modality === "system")
    return { id, category: "system", text: description, urgent: false };
  const toMe = record.reasonCode === "direct-target";
  if (record.detailLevel === "reduced") {
    return { id, category: "ambient", text: description, urgent: false };
  }
  const speech = record.speech;
  const actor = speech?.speakerPersonaId ?? record.actorId;
  const person =
    (speech && names.get(speech.speakerPersonaId)) ??
    (record.actorId ? names.get(record.actorId) : undefined);
  let text = description;
  if (speech && !description.includes(speech.text)) {
    const verb = SPEECH_VERBS[speech.kind];
    text =
      person === undefined
        ? sentence(`${description} "${speech.text}"`)
        : speech.kind === "emote"
          ? sentence(`${person} ${speech.text}`)
          : sentence(`${person} ${verb}, "${speech.text}"`);
  }
  if (actor === undefined) return { id, category: "ambient", text, urgent: false };
  const category: LiveCategory = speech && toMe ? "speech-to-me" : "nearby";
  return {
    id,
    category,
    ...(person === undefined ? {} : { person }),
    text,
    urgent: category === "speech-to-me",
  };
}

export function connectLive(options: {
  readonly origin: string;
  readonly credential: () => Promise<string>;
  readonly onEvent: (event: LiveEvent) => void;
  readonly onStatus: (status: LiveStatus) => void;
  readonly window?: Window;
}): Live {
  const { origin, credential, onEvent, onStatus } = options;
  const win: Window | undefined = options.window ?? globalThis.window;
  const names = new Map<string, string>();
  const seen = new Set<string>();
  let serial = 0;
  let client: SceneProjectionClient | undefined;
  let lookup: AbortController | undefined;
  let closed = false;
  let current: LiveStatus["kind"] | undefined;
  let everLive = false;
  let sinceDrop = 0;
  // The SDK may say "ready" before it delivers what was replayed, so the count keeps growing for a while.
  let catchingUpUntil = 0;

  const report = (status: LiveStatus): void => {
    if (closed) return;
    if (status.kind === current && status.kind !== "unavailable") return;
    if (status.kind === "lost" || status.kind === "unavailable") sinceDrop = 0;
    current = status.kind;
    onStatus(status);
  };

  const remember = (record: SceneWhoIsHereResult | ScenePresence): void => {
    if (record.type === "presence") names.set(record.id, record.name);
    else for (const actor of record.actors) names.set(actor.id, actor.name);
  };

  const observe = (record: Observed): void => {
    if (closed) return;
    serial += 1;
    const event = toEvent(record, names, serial);
    if (seen.has(event.id)) return;
    seen.add(event.id);
    sinceDrop += 1;
    onEvent(event);
    if (current === "live" && Date.now() < catchingUpUntil)
      onStatus({ kind: "live", caughtUp: sinceDrop });
  };

  const changed = (status: SceneStreamStatus): void => {
    switch (status) {
      case "ready":
        if (current !== "live") {
          if (everLive) catchingUpUntil = Date.now() + CATCH_UP_MS;
          report({ kind: "live", caughtUp: everLive ? sinceDrop : 0 });
          everLive = true;
          client?.whoIsHere();
        }
        return;
      case "connecting":
        report(everLive ? { kind: "lost" } : { kind: "connecting" });
        return;
      case "recovering":
        report({ kind: "lost" });
        return;
      default:
        report({ kind: "unavailable", reason: unavailableReason(status) });
    }
  };

  const open = (scene: SceneProjectionClient): void => {
    scene.connect().catch(() => {
      if (client === scene)
        report({ kind: "unavailable", reason: unavailableReason("unavailable") });
    });
  };

  const start = async (): Promise<void> => {
    report({ kind: "connecting" });
    lookup?.abort();
    const controller = new AbortController();
    lookup = controller;
    let scope: BrowserScope | undefined;
    try {
      const directory = await new WorldClient(origin).readDirectory(credential, controller.signal);
      scope = directory.entries[0];
    } catch {
      if (lookup === controller)
        report({ kind: "unavailable", reason: "The world could not be reached." });
      return;
    }
    if (closed || lookup !== controller) return;
    if (scope === undefined) {
      report({ kind: "unavailable", reason: "This sign-in has no place in a world to watch." });
      return;
    }
    const found = scope;
    const scene = new SceneProjectionClient(
      found,
      (signal) => sceneSocket(found, credential, origin, { signal }),
      changed,
      undefined,
      undefined,
      observe,
      remember,
    );
    client = scene;
    open(scene);
  };

  const reconnect = (): void => {
    if (closed) return;
    if (client) open(client);
    else void start();
  };

  const resume = (): void => {
    if (current === "lost" || current === "unavailable") reconnect();
  };
  const onVisibility = (): void => {
    if (win?.document.visibilityState === "visible") resume();
  };
  win?.document.addEventListener("visibilitychange", onVisibility);
  win?.addEventListener("online", resume);

  void start();

  return {
    reconnect,
    close(): void {
      if (closed) return;
      closed = true;
      win?.document.removeEventListener("visibilitychange", onVisibility);
      win?.removeEventListener("online", resume);
      lookup?.abort();
      const scene = client;
      client = undefined;
      void scene?.disconnect();
    },
  };
}
