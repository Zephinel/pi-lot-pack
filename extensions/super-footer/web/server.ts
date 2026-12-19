/**
 * The browser page's server: opened only when the user asks for the page, on 127.0.0.1 at a port the system
 * picks, under a path with a one-time token. It answers only that token and only with its own host name, so another
 * site in the browser cannot reach it (DNS rebinding included); a change must come from the page itself, as JSON. It
 * closes when no page has been open for a while, after 30 minutes without a change, or with the session.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import type { Unreadable } from "./state.ts";

/** What the server serves and does; the extension gives it, the server holds no state of the footer. */
export interface WebSource {
  /**
   * Everything the page shows; sent when it differs from what was sent. The footer is drawn in the terminal's columns, so
   * the page shows what the terminal shows.
   */
  state(page?: string): unknown;
  /** The footer alone, for a moving effect's next frame; with `preview`, a change the page only looks at. */
  frame(preview?: unknown): unknown;
  /** One module in each color and effect. */
  variants(id: string): unknown;
  /**
   * A change the page `page` asks for: done and saved, or why not. `changed`: whether the file changed; `undo`: the number
   * of the change when the page can take it back; `unreadable`: the modules whose picked text color it made hard to read.
   */
  act(body: unknown, page: string): { readonly ok: true; readonly changed?: boolean; readonly undo?: number; readonly unreadable?: readonly Unreadable[] } | { readonly ok: false; readonly why: string };
  /** Whether a change can be looked at: one that cannot is said, and the page's footer stays as it was. */
  preview(body: unknown): { readonly ok: true } | { readonly ok: false; readonly why: string };
}

export interface WebOptions {
  /** Close after this long with no change and no page asking (30 minutes). */
  readonly idleMs?: number;
  /** Close after this long with no page open: long enough for a reload, short enough not to linger. */
  readonly lonelyMs?: number;
  /** How often the page is sent a new frame while it is open: the footer's frame (`view.ts`). */
  readonly frameMs?: number;
  /** How many frames between two looks at the whole state. */
  readonly stateEvery?: number;
  readonly onClose?: () => void;
  readonly now?: () => number;
}

export interface WebServer {
  readonly url: string;
  /** Something changed outside the page (the terminal page, a file): send the state again soon. */
  changed(): void;
  close(): void;
}

const ASSETS = new URL("./page/", import.meta.url);
const asset = (name: string) => readFileSync(new URL(name, ASSETS), "utf8");
const TYPES: Readonly<Record<string, string>> = { "": "text/html; charset=utf-8", "cells.js": "text/javascript; charset=utf-8", "drawer.js": "text/javascript; charset=utf-8", "page.js": "text/javascript; charset=utf-8", "page.css": "text/css; charset=utf-8", "icon.svg": "image/svg+xml" };
const FILES: Readonly<Record<string, string>> = { "": "index.html", "cells.js": "cells.js", "drawer.js": "drawer.js", "page.js": "page.js", "page.css": "page.css", "icon.svg": "icon.svg" };
const MOST_BODY = 64 * 1024;
/** A page's name for itself: made by the page, random, so one page cannot take back or look at another's change by chance. */
const PAGE_ID = /^[A-Za-z0-9_-]{16,64}$/;
const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function startWebServer(source: WebSource, options: WebOptions = {}): Promise<WebServer> {
  const idleMs = options.idleMs ?? 30 * 60_000;
  const lonelyMs = options.lonelyMs ?? 60_000;
  const frameMs = options.frameMs ?? 80;
  const stateEvery = options.stateEvery ?? 5;
  const now = options.now ?? Date.now;
  const token = randomBytes(32).toString("base64url");
  /** Each open page and what it was last sent. `seen`: the number of the page's last look: an older one is dropped, whatever order they come in. */
  interface Page { readonly id: string; readonly response: ServerResponse; preview?: { readonly change: unknown; readonly key: string; readonly seq: number }; seen?: number; lastState?: string; lastFrame?: string }
  const pages = new Map<ServerResponse, Page>();
  let port = 0;
  let lastActive = now();
  let ticks = 0;
  let dirty = true;
  let closed = false;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let lonely: ReturnType<typeof setTimeout> | undefined;

  const write = (page: Page, event: string, data: string) => page.response.write(`event: ${event}\ndata: ${data}\n\n`);
  const tick = () => {
    if (now() - lastActive > idleMs) { close(); return; }
    if (!pages.size) return;
    ticks += 1;
    const stateDue = dirty || ticks % stateEvery === 0;
    dirty = false;
    // Each drawn once, however many pages have it.
    const states = new Map<string, string>();
    const frames = new Map<string, string>();
    const once = (made: Map<string, string>, key: string, draw: () => unknown) => {
      if (!made.has(key)) made.set(key, JSON.stringify(draw()));
      return made.get(key)!;
    };
    try {
      for (const page of pages.values()) {
        if (stateDue) {
          // Each page's own: whether it has a change to take back is its own.
          const state = once(states, page.id, () => source.state(page.id));
          if (state !== page.lastState) {
            page.lastState = state;
            write(page, "state", state);
            // A new state comes with the footer as saved, also to a page looking at a change: what it shows of the saved
            // settings (Not shown, and the footer when the look ends) is then the new one.
            const saved = once(frames, "", () => source.frame());
            write(page, "frame", saved);
            page.lastFrame = page.preview ? undefined : saved;
          }
        }
        // Each change looked at drawn once, however many pages have it; each page's own look number is put on
        // as it is sent, so that two pages looking at one change each get theirs.
        const drawn = once(frames, page.preview?.key ?? "", () => (page.preview ? source.frame(page.preview.change) : source.frame()));
        const frame = page.preview ? `{"seq":${page.preview.seq},${drawn.slice(1)}` : drawn;
        if (frame !== page.lastFrame) { page.lastFrame = frame; write(page, "frame", frame); }
      }
    } catch {
      // A failed frame is drawn again on the next tick; the terminal footer has its own fallback.
    }
  };
  const lonelyCheck = () => {
    if (lonely) clearTimeout(lonely);
    // A page's connection ends as the server closes: nothing is left to wait for.
    lonely = pages.size || closed ? undefined : setTimeout(() => { if (!pages.size) close(); }, lonelyMs);
  };
  function close() {
    if (closed) return;
    closed = true;
    if (ticker) clearInterval(ticker);
    if (lonely) clearTimeout(lonely);
    for (const page of pages.values()) { write(page, "closed", "{}"); page.response.end(); }
    pages.clear();
    server.close();
    server.closeAllConnections?.();
    options.onClose?.();
  }

  const reply = (response: ServerResponse, status: number, type?: string, body?: string) => {
    response.writeHead(status, { ...HEADERS, ...(type ? { "Content-Type": type } : {}) });
    response.end(body);
  };
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    // Only this host name: a page of another site that rebinds its name to 127.0.0.1 sends its own (DNS rebinding).
    if (request.headers.host !== `127.0.0.1:${port}`) return reply(response, 403);
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const prefix = `/${token}/`;
    if (!url.pathname.startsWith(prefix)) return reply(response, 404);
    const rest = url.pathname.slice(prefix.length);
    if (request.method === "GET" && Object.hasOwn(FILES, rest)) return reply(response, 200, TYPES[rest], asset(FILES[rest]!));
    if (request.method === "GET" && rest === "events") {
      response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream", Connection: "keep-alive" });
      // The page's own name for itself, to say which page a change and a look are from.
      const named = url.searchParams.get("page") ?? "";
      pages.set(response, { id: PAGE_ID.test(named) ? named : randomBytes(12).toString("base64url"), response });
      lastActive = now();
      dirty = true;
      lonelyCheck();
      request.on("close", () => { pages.delete(response); lonelyCheck(); });
      tick();
      return;
    }
    if (request.method === "GET" && rest === "variants") {
      lastActive = now();
      const id = url.searchParams.get("id") ?? "";
      return reply(response, 200, "application/json", JSON.stringify(source.variants(id)));
    }
    if (request.method === "POST" && (rest === "act" || rest === "preview")) {
      // From the page itself: a form or a page of another site cannot send JSON with this origin.
      if (request.headers.origin !== `http://127.0.0.1:${port}` || !(request.headers["content-type"] ?? "").startsWith("application/json")) return reply(response, 403);
      let body = "";
      let tooBig = false;
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; if (body.length > MOST_BODY) { tooBig = true; request.destroy(); } });
      request.on("end", () => {
        if (tooBig) return;
        let parsed: unknown;
        try { parsed = JSON.parse(body); } catch { return reply(response, 400); }
        lastActive = now();
        if (rest === "preview") {
          // The page's own: a change to look at, or none (null) to see the footer as it is saved again.
          const { action, page: id, seq } = (parsed ?? {}) as { action?: unknown; page?: unknown; seq?: unknown };
          if (typeof id !== "string" || action === undefined || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) return reply(response, 400);
          const said = [...pages.values()].filter((page) => page.id === id);
          if (!said.length) return reply(response, 404);
          // A look older than one the page already sent changes nothing; a refused one ends what was looked at before.
          if (said.every((page) => (page.seen ?? 0) >= seq)) return reply(response, 200, "application/json", JSON.stringify({ ok: true }));
          const result = action === null ? { ok: true as const } : source.preview(action);
          for (const page of said) {
            page.seen = seq;
            page.preview = result.ok && action !== null ? { change: action, key: JSON.stringify(action), seq } : undefined;
          }
          reply(response, 200, "application/json", JSON.stringify(result));
          tick();
          return;
        }
        // The page's own name comes with each change: what it can take back is its own.
        const { action, page: id } = (parsed ?? {}) as { action?: unknown; page?: unknown };
        if (typeof id !== "string" || !PAGE_ID.test(id) || action === undefined) return reply(response, 400);
        const result = source.act(action, id);
        dirty = true;
        reply(response, 200, "application/json", JSON.stringify(result));
        tick();
      });
      return;
    }
    return reply(response, 404);
  };
  const server = createServer(handle);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      port = typeof address === "object" && address ? address.port : 0;
      ticker = setInterval(tick, frameMs);
      ticker.unref?.();
      lonelyCheck();
      lonely?.unref?.();
      resolve({ url: `http://127.0.0.1:${port}/${token}/`, changed: () => { dirty = true; }, close });
    });
  });
}
