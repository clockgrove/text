// The play view: one self-contained HTML file built to dist/view/index.html, served as the MCP App
// resource and as the standalone page.
import { readFile } from "node:fs/promises";

export const VIEW_URI = "ui://clockgrove/play.html";

// This module sits one level below the package root both in src/ and in dist/.
const VIEW_FILE = new URL("../dist/view/index.html", import.meta.url);

const NOT_BUILT =
  "<!doctype html><meta charset=utf-8><title>Clockgrove</title><p>The play view is not built: run <code>pnpm build</code>.</p>";

/** The built view, read at each request, or a page saying it is not built. */
export async function viewHtml(): Promise<string> {
  try {
    return await readFile(VIEW_FILE, "utf8");
  } catch {
    return NOT_BUILT;
  }
}

/** The world's origin in the forms the view connects with: http(s) for requests, ws(s) for its live feed. */
export function worldConnectOrigins(origin: string): string[] {
  const http = new URL(origin).origin;
  return [http, http.replace(/^http/u, "ws")];
}

/** The standalone page's Content-Security-Policy: inline script and style, connections only to itself and the world. */
export function pageCsp(origin: string): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src 'self' ${worldConnectOrigins(origin).join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
