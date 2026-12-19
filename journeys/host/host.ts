// The journeys' chat host, built on the MCP Apps SDK's reference host bridge (AppBridge), as the SDK's
// basic-host example does: an MCP client of the server signed in with the player's token (held in memory),
// the app's resource rendered in a sandboxed frame under the CSP it declares, its tool calls proxied to
// the server, and what it posts to the chat or the model's context listed on the page. The model's turn is
// played by calling start_game once and handing the app its input and result.
import {
  AppBridge,
  getToolUiResourceUri,
  isToolVisibilityAppOnly,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

// The root type-check has no DOM library (src/server.ts declares a HeadersInit of its own), so this names
// the few DOM members the host uses.
interface HostElement {
  id: string;
  title: string;
  textContent: string | null;
  value: string;
  append(...nodes: HostElement[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => void): void;
}
interface HostFrame extends HostElement {
  srcdoc: string;
  readonly contentWindow: unknown;
  readonly style: { height: string };
}
interface HostWindow {
  readonly document: {
    getElementById(id: string): HostElement | null;
    createElement(tag: string): HostElement;
  };
  readonly location: { readonly href: string };
}
const { document, location } = globalThis as unknown as HostWindow;

function element(id: string): HostElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`#${id} is missing`);
  return found;
}

function list(id: string, text: string): void {
  const item = document.createElement("li");
  item.textContent = text;
  element(id).append(item);
}

function texts(content: readonly { type: string; text?: string }[]): string {
  return content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join(" ");
}

/** The resource's HTML under a Content-Security-Policy that lets it connect only where it declared. */
function withCsp(html: string, connectDomains: readonly string[]): string {
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    `connect-src ${connectDomains.length > 0 ? connectDomains.join(" ") : "'none'"}`,
  ].join("; ");
  return html.replace(
    /<head>/iu,
    `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`,
  );
}

async function play(token: string): Promise<void> {
  const client = new Client({ name: "journey-host", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", location.href), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  const { tools } = await client.listTools();
  for (const tool of tools) if (!isToolVisibilityAppOnly(tool)) list("host-model-tools", tool.name);
  const start = tools.find((tool) => tool.name === "start_game");
  const uri = start === undefined ? undefined : getToolUiResourceUri(start);
  if (uri === undefined) throw new Error("start_game links no view");
  element("host-ui").textContent = uri;

  const [content] = (await client.readResource({ uri })).contents;
  if (content === undefined || !("text" in content)) throw new Error(`${uri} has no HTML`);
  const meta = content._meta as { ui?: { csp?: { connectDomains?: string[] } } } | undefined;

  const frame = document.createElement("iframe") as HostFrame;
  frame.id = "app-frame";
  frame.title = "Clockgrove play view";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  element("app-slot").append(frame);

  const bridge = new AppBridge(
    client,
    { name: "journey-host", version: "1.0.0" },
    {
      openLinks: {},
      serverTools: {},
      logging: {},
      message: { text: {} },
      updateModelContext: { text: {} },
    },
    { hostContext: { theme: "light", displayMode: "inline" } },
  );
  bridge.onmessage = async (params) => {
    list("host-messages", texts(params.content));
    return {};
  };
  bridge.onupdatemodelcontext = async (params) => {
    list("host-context", texts(params.content ?? []));
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height !== undefined) frame.style.height = `${height}px`;
  };
  const initialized = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve();
  });
  await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
  frame.srcdoc = withCsp(content.text, meta?.ui?.csp?.connectDomains ?? []);
  await initialized;

  await bridge.sendToolInput({ arguments: {} });
  list("host-calls", "start_game");
  await bridge.sendToolResult(
    (await client.callTool({ name: "start_game", arguments: {} })) as CallToolResult,
  );
}

element("connect").addEventListener("submit", (event) => {
  event.preventDefault();
  const token = element("host-token");
  const value = token.value;
  token.value = "";
  play(value).catch((error: unknown) => list("host-errors", String(error)));
});
