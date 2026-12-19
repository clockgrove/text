// Types for tools/local-world.mjs, so TypeScript tests can import it.

/** The world toolchain's command (`clockgrove`'s bin), run with node. */
export declare const WORLD_COMMAND: string;
/** The test pack the world runs (test/world/pack). */
export declare const WORLD_PACK: string;

/** A principal the world signed in for local play, and its bearer credential. */
export interface WorldPrincipal {
  readonly principalId: string;
  readonly credential: string;
}

/** The world's version 1 ready line, the first line `clockgrove world dev` prints on stdout. */
export interface WorldReady {
  readonly event: "clockgrove.world.ready";
  readonly version: 1;
  /** The world's HTTP origin, such as `http://127.0.0.1:43495`. */
  readonly origin: string;
  /** The scene socket's URL. */
  readonly scene: string;
  readonly scope: {
    readonly tenantId: string;
    readonly worldId: string;
    readonly timelineId: string;
    readonly spaceId: string;
  };
  readonly spaces: readonly string[];
  readonly pack: {
    readonly id: string;
    readonly version: string;
    readonly contentHash: string;
  };
  readonly seed: string | null;
  readonly scenario: string | null;
  readonly clock: {
    readonly running: boolean;
    readonly advance: string;
  };
  readonly owner: WorldPrincipal;
  readonly player: WorldPrincipal;
  readonly mcp: {
    readonly anonymous: string;
    readonly static: { readonly url: string; readonly token: string };
    readonly oauth: { readonly url: string; readonly issuer: string };
  };
}

export interface StartWorldOptions {
  readonly seed?: string;
  /** A named scenario of the pack (test/world/pack/local-scenarios/<scenario>.json). */
  readonly scenario?: string;
  /** The loopback port; 0, the default, picks a free one. */
  readonly port?: number;
  /** Where the world keeps its private games (its `XDG_STATE_HOME`). */
  readonly stateDirectory?: string;
  /** The world command to run with node; `WORLD_COMMAND` by default. */
  readonly command?: string;
}

export interface LocalWorld {
  /** The parsed ready line; rejects when the world exits first or prints something else. */
  readonly ready: Promise<WorldReady>;
  /** The command's exit code, or `signal <name>`, however the world ends. */
  readonly exited: Promise<number | string>;
  /** Sends SIGTERM and resolves with what `exited` resolves with. */
  stop(): Promise<number | string>;
}

export declare function startWorld(options?: StartWorldOptions): LocalWorld;

/** One request the proxy forwarded to the world. Authorization and bodies are never logged. */
export interface LoggedRequest {
  readonly method: string;
  /** The path and query. */
  readonly path: string;
  /** The request's `traceparent` header. */
  readonly traceparent: string | undefined;
  /** The world's `traceresponse` header: the trace context it handled the request under. */
  readonly traceresponse: string | undefined;
}

export interface RequestLog {
  /** The proxy's origin; send world requests here. */
  readonly origin: string;
  /** Every request so far, in the order the world answered. */
  readonly entries: readonly LoggedRequest[];
  close(): Promise<void>;
}

/** A loopback proxy to the world at `origin` that logs each request's trace headers. */
export declare function logRequests(origin: string): Promise<RequestLog>;
