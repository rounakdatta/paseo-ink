// Stand-ins for Ink's HTTP API and for the parts of Paseo the plugin uses, so the tests run the
// plugin's real code from the RPCs and hooks down to the HTTP calls.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentToolContext, AgentToolDefinition, AgentToolResult, PluginHookContext, PluginServerContext } from "@getpaseo/plugin/server";
import { vi } from "vitest";
import { startInk, type TIMING } from "../server/app";
import type { Connection } from "../server/connect";
import { Ink } from "../server/ink";
import type { PrRef, PrState } from "../server/prs";
import type { BoardRecord } from "../server/store";
import { canvasWatch, disableRpc, enableRpc, type CanvasState } from "../shared/rpc";

type PaseoApi = PluginHookContext["paseo"];

export interface FakeObject {
  id: string;
  type: string;
  props: Record<string, unknown>;
  [key: string]: unknown;
}

export interface FakeAsk {
  id: string;
  question?: string;
  createdAt?: number;
  [key: string]: unknown;
}

export interface FakeBoard {
  id: string;
  token: string;
  title: string;
  status: "unclaimed" | "claimed";
  visibility: string;
  published: boolean;
  anonymous: boolean;
  code: boolean;
  deleted: boolean;
  /** Keyed by id, as Ink's `?format=json` sends them. */
  objects: Record<string, FakeObject>;
  asks: FakeAsk[];
}

/**
 * How /access answers a caller with no token: `ink-refuses` is Ink's own 403 for a private board,
 * `proxy-refuses` a 403 page from something in between, `no-canRead` an answer missing the field.
 */
export type StrangerMode = "normal" | "ink-refuses" | "proxy-refuses" | "no-canRead";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export class FakeInk {
  readonly boards = new Map<string, FakeBoard>();
  readonly calls: string[] = [];
  readonly writes: { boardId: string; summary?: string; ops: Record<string, unknown>[] }[] = [];
  created = 0;
  /** Requests the plugin abandoned (an aborted long-poll, say). */
  aborted = 0;
  /** /access requests answered but not yet delivered (see `accessDelayMs`). */
  pendingAccess = 0;
  stranger: StrangerMode = "normal";
  /** Ink cannot be reached at all; the error says this. */
  down = false;
  downMessage = "fetch failed";
  /** /access is not an endpoint (Ink's own 404 for an unknown path). */
  accessMissing = false;
  /** The next this-many stranger /access calls get Ink's "no such board", though it exists. */
  notFoundTimes = 0;
  /** /asks answers 200 with something that is not JSON. */
  garbage = false;
  /** A board creation takes this long (ms). */
  createDelayMs = 0;
  /** /access answers as the board is when asked, this much later (ms). */
  accessDelayMs = 0;
  /** Refuse every write with this message. */
  refuseWrites: string | null = null;
  /**
   * /asks returns only asks pinned after `since`, as Ink may. Off by default: every open ask comes
   * back on every poll, the poller's worst case.
   */
  sinceFilters = false;
  readonly ink: Ink;

  constructor() {
    this.ink = new Ink("https://ink.test", this.fetch);
  }

  /** The latest board, or the one named. */
  board(id?: string): FakeBoard {
    const board = id ? this.boards.get(id) : [...this.boards.values()].at(-1);
    if (!board) throw new Error("no such fake board");
    return board;
  }

  claim(id?: string): FakeBoard {
    const board = this.board(id);
    board.status = "claimed";
    board.visibility = "private";
    return board;
  }

  private readonly holds = new Map<string, Set<() => void>>();

  /** Someone pins a question on the latest board, now. A held asks poll answers at once. */
  pin(ask: FakeAsk): void {
    const board = this.board();
    board.asks.push({ status: "open", createdBy: "visitor", createdAt: Date.now(), ...ask });
    for (const wake of this.holds.get(board.id) ?? []) wake();
  }

  /** Waits `ms`, or less if `wakeOn` names a board that gets a question meanwhile. */
  private wait(ms: number, signal?: AbortSignal | null, wakeOn?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        this.aborted += 1;
        return reject(signal.reason);
      }
      let holds: Set<() => void> | undefined;
      const finish = () => {
        clearTimeout(timer);
        holds?.delete(wake);
        signal?.removeEventListener("abort", abandon);
      };
      const wake = () => {
        finish();
        resolve();
      };
      const abandon = () => {
        finish();
        this.aborted += 1;
        reject(signal?.reason);
      };
      const timer = setTimeout(wake, ms);
      if (wakeOn) {
        holds = this.holds.get(wakeOn) ?? new Set<() => void>();
        this.holds.set(wakeOn, holds);
        holds.add(wake);
      }
      signal?.addEventListener("abort", abandon, { once: true });
    });
  }

  count(pattern: RegExp): number {
    return this.calls.filter((call) => pattern.test(call)).length;
  }

  private readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const token = (init.headers as Record<string, string> | undefined)?.authorization?.replace(/^Bearer /, "");
    this.calls.push(`${method} ${url.pathname}${token ? " +token" : ""}`);
    if (this.calls.length > 20_000) throw new Error("runaway: the plugin is calling Ink in a loop");
    if (this.down) throw new TypeError(this.downMessage);
    const route = url.pathname.split("/").slice(3);

    if (route[0] === "primitives") return json(200, { placement: {}, primitives: { "ink/note@1": { type: "ink/note@1", label: "Note", category: "content" } } });
    if (method === "POST" && route.length === 1 && route[0] === "boards") {
      if (this.createDelayMs) await this.wait(this.createDelayMs, init.signal);
      this.created += 1;
      const id = `brd_${this.created}k7q2w9e4r6t8y1u3i5o0p`;
      const title = String((JSON.parse(String(init.body)) as { title?: unknown }).title);
      this.boards.set(id, {
        id,
        token: `inks_secret${this.created}_abcdefghijkl`,
        title,
        status: "unclaimed",
        visibility: "private",
        published: false,
        anonymous: false,
        code: false,
        deleted: false,
        objects: {},
        asks: [],
      });
      return json(201, { board: { id, url: `https://ink.test/board/${id}`, status: "unclaimed" }, token: this.board(id).token });
    }

    const board = route[0] === "boards" ? this.boards.get(route[1]) : undefined;
    const rest = route.slice(2).join("/");
    const owner = token !== undefined;
    if (this.accessMissing && rest === "access") return json(404, { error: "not_found", message: `No such endpoint: ${method} ${url.pathname}` });
    if (rest === "access" && !owner && this.notFoundTimes > 0) {
      this.notFoundTimes -= 1;
      return json(404, { error: "not_found", message: "That board does not exist." });
    }
    if (!board || board.deleted) return json(404, { error: "not_found", message: "That board does not exist." });
    if (owner && token !== board.token) return json(401, { error: "unauthorized", message: "That token does not open this board." });

    if (method === "GET" && rest === "access") {
      const answer = this.access(board, owner);
      if (!this.accessDelayMs) return answer;
      this.pendingAccess += 1;
      try {
        await this.wait(this.accessDelayMs, init.signal);
      } finally {
        this.pendingAccess -= 1;
      }
      return answer;
    }
    if (!owner) return json(401, { error: "unauthorized", message: "This call needs the board's token." });

    if (method === "GET" && rest === "") {
      if (url.searchParams.get("format") === "json") return json(200, { board: { id: board.id }, meta: {}, objects: board.objects });
      return new Response(`outline of ${board.id}`, { status: 200 });
    }
    if (method === "POST" && rest === "tx") {
      if (this.refuseWrites) return json(400, { error: "invalid_transaction", message: this.refuseWrites });
      const body = JSON.parse(String(init.body)) as { summary?: string; ops: Record<string, unknown>[] };
      this.writes.push({ boardId: board.id, ...body });
      for (const op of body.ops) {
        const target = typeof op.id === "string" ? board.objects[op.id] : undefined;
        if (op.op === "update" && target) target.props = { ...target.props, ...(op.props as object) };
      }
      return json(200, { ok: true, applied: body.ops.length });
    }
    if (method === "GET" && rest === "asks") {
      if (this.garbage) return new Response("<html>Bad gateway</html>", { status: 200 });
      const since = Number(url.searchParams.get("since"));
      const open = () => (this.sinceFilters ? board.asks.filter((ask) => (ask.createdAt ?? -Infinity) > since) : board.asks);
      if (open().length === 0) await this.wait(Number(url.searchParams.get("wait") ?? 0) * 1000, init.signal, board.id);
      return json(200, { asks: open(), now: Date.now() });
    }
    if (method === "POST" && /^asks\/[^/]+\/answer$/.test(rest)) {
      board.asks = board.asks.filter((ask) => ask.id !== route[3]);
      return json(200, { ok: true });
    }
    return json(404, { error: "not_found", message: `No such endpoint: ${method} ${url.pathname}` });
  }) as typeof fetch;

  /** /access as Ink answers it: a stranger's view without a token, the owner's with it. */
  private access(board: FakeBoard, owner: boolean): Response {
    const opened = board.published || board.anonymous || board.code || board.visibility !== "private";
    if (owner) {
      return json(200, { status: board.status, visibility: board.visibility, published: board.published, anonymous: board.anonymous, code: board.code, canRead: true, role: "owner" });
    }
    if (this.stranger === "proxy-refuses") return new Response("<html><body>403 Forbidden</body></html>", { status: 403 });
    if (this.stranger === "ink-refuses" && board.status === "claimed" && !opened) return json(403, { error: "forbidden", message: "This board is private." });
    const body: Record<string, unknown> = {
      status: board.status,
      visibility: board.visibility,
      published: board.published,
      anonymous: board.anonymous,
      code: board.code,
      canRead: board.status === "unclaimed" || opened,
      role: board.status === "unclaimed" ? "owner" : null,
    };
    if (this.stranger === "no-canRead") delete body.canRead;
    return json(200, body);
  }
}

export interface Sent {
  agentId: string;
  text: string;
  messageId?: string;
  behavior?: string;
}

/** The parts of Paseo the plugin uses. Like Paseo, it keeps one copy of a message per id. */
export class FakePaseo {
  /** Every send the plugin made, repeats included. */
  readonly sends: Sent[] = [];
  /** What reached the chat. */
  readonly landed: Sent[] = [];
  private readonly receipts = new Set<string>();
  readonly running = new Set<string>();
  readonly entries: { turnId: string; item: { type: string; text: string } }[] = [];
  readonly paths = new Map<string, string>();
  readonly deleted = new Set<string>();
  readonly archived = new Set<string>();
  /**
   * Replaces delivery for a message Paseo has not seen: call `land` to put it in the chat. Resolving
   * without landing it is a message queued behind a running turn.
   */
  onSend: ((agentId: string, messageId: string | undefined, sent: Sent) => Promise<void>) | null = null;

  land(sent: Sent): void {
    if (!this.landed.includes(sent)) this.landed.push(sent);
  }

  /** The plugin's messages of a kind that reached the chat. */
  sent(kind: "on" | "ask"): Sent[] {
    return this.landed.filter((send) => send.messageId?.startsWith(`ink-${kind}-`));
  }

  /** The plugin's sends of a kind, repeats included. */
  attempts(kind: "on" | "ask"): Sent[] {
    return this.sends.filter((send) => send.messageId?.startsWith(`ink-${kind}-`));
  }

  readonly api = {
    agents: {
      ref: (agentId: string) => ({
        send: async (text: string, options: { messageId?: string; activeTurnBehavior?: string } = {}) => {
          const sent: Sent = { agentId, text, messageId: options.messageId, behavior: options.activeTurnBehavior };
          this.sends.push(sent);
          const key = options.messageId ? `${agentId}:${options.messageId}` : null;
          if (key && this.receipts.has(key)) return;
          if (key) this.receipts.add(key);
          try {
            if (this.onSend) await this.onSend(agentId, options.messageId, sent);
            else this.land(sent);
          } catch (error) {
            if (key && !this.landed.includes(sent)) this.receipts.delete(key);
            throw error;
          }
        },
        timeline: { refetch: async () => ({ entries: this.entries }) },
        refresh: async () =>
          this.deleted.has(agentId) ? null : { agent: {
            id: agentId, title: "Chat " + agentId, cwd: this.paths.get(agentId) ?? process.cwd(),
            status: this.running.has(agentId) ? "running" : "idle",
            archivedAt: this.archived.has(agentId) ? new Date().toISOString() : null }, project: null },
      }),
    },
  } as unknown as PaseoApi;
}

export const AGENT = "agent-1";

type Handler = (input: unknown, context: unknown) => Promise<unknown>;

export interface Harness {
  ink: FakeInk;
  paseo: FakePaseo;
  dataDir: string;
  /** Every state the app was shown, oldest first. */
  states: CanvasState[];
  state(): CanvasState;
  record(): BoardRecord | undefined;
  prQueries: PrRef[][];
  rpc<T>(contract: { input: { parse(x: unknown): unknown }; output: { parse(x: unknown): T } }, input: unknown): Promise<T>;
  enable(agentId?: string): Promise<CanvasState>;
  disable(agentId?: string): Promise<CanvasState>;
  hook(name: "agent.archive.after" | "agent.turn.after" | "agent.close.after", agentId?: string): Promise<void>;
  open(request?: Record<string, unknown>): Promise<AgentToolDefinition[]>;
  call(name: string, input?: unknown, agentId?: string): Promise<AgentToolResult>;
  run(ms: number): Promise<void>;
  /** Runs the clock in small steps until `done` holds, or fails after `limitMs`. */
  runUntil(done: () => boolean, limitMs: number): Promise<void>;
  stop(): void;
}

const running = new Set<() => void>();
const dirs = new Set<string>();

/** Stops every plugin a test started and deletes the folders it made. */
export function stopAll(): void {
  for (const stop of running) stop();
  running.clear();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.clear();
}

export async function harness(
  options: {
    ink?: FakeInk; paseo?: FakePaseo; dataDir?: string; timing?: Partial<typeof TIMING>; prStates?: Map<string, PrState>;
    /** Just restarted, and nothing has happened yet: only the plugin's own connection reaches Paseo. */
    connect?: () => Promise<Connection>;
  } = {},
): Promise<Harness> {
  const ink = options.ink ?? new FakeInk();
  const paseo = options.paseo ?? new FakePaseo();
  const dataDir = options.dataDir ?? mkdtempSync(path.join(os.tmpdir(), "ink-app-"));
  dirs.add(dataDir);
  const hooks = new Map<string, Handler>();
  const handlers = new Map<unknown, Handler>();
  const server = {
    addHook: (name: string, handler: Handler) => {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
    handle: (contract: unknown, handler: Handler) => {
      handlers.set(contract, handler);
    },
  } as unknown as PluginServerContext;
  const prQueries: PrRef[][] = [];
  const stopPlugin = startInk(server, {
    dataDir,
    ink: ink.ink,
    tickMs: 1_000,
    allowUnclaimed: false,
    timing: options.timing,
    connect: options.connect ?? (() => new Promise(() => {})),
    fetchPrStates: async (refs) => {
      prQueries.push(refs);
      return options.prStates ?? new Map();
    },
  });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopPlugin();
    running.delete(stop);
  };
  running.add(stop);

  const context = { paseo: paseo.api };
  const states: CanvasState[] = [];
  if (!options.connect) await handlers.get(canvasWatch)!({ agentId: AGENT }, { ...context, signal: new AbortController().signal, push: async (state: CanvasState) => void states.push(state) });

  const open = async (request: Record<string, unknown> = {}) => {
    const full = { purpose: "interactive", background: false, capabilities: { tools: true }, tools: [] as AgentToolDefinition[], ...request };
    const out = (await hooks.get("agent.open.before")!({ request: full }, context)) as { tools: AgentToolDefinition[] };
    return out.tools;
  };
  const run = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  return {
    ink,
    paseo,
    dataDir,
    states,
    state: () => states.at(-1)!,
    record: () => {
      try {
        return (JSON.parse(readFileSync(path.join(dataDir, "boards.json"), "utf8")) as { boards: Record<string, BoardRecord> }).boards[AGENT];
      } catch {
        return undefined;
      }
    },
    prQueries,
    rpc: async (contract, input) => contract.output.parse(await handlers.get(contract)!(contract.input.parse(input), context)),
    enable: async (agentId = AGENT) => (await handlers.get(enableRpc)!({ agentId }, context)) as CanvasState,
    disable: async (agentId = AGENT) => (await handlers.get(disableRpc)!({ agentId }, context)) as CanvasState,
    hook: async (name, agentId = AGENT) => {
      await hooks.get(name)!({ agent: { id: agentId }, turnId: null, archivedAt: new Date().toISOString() }, context);
    },
    open,
    call: async (name, input = {}, agentId = AGENT) => {
      const tool = (await open()).find((candidate) => candidate.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      const toolContext = { agent: { id: agentId }, paseo: paseo.api, notifications: {}, signal: new AbortController().signal } as unknown as AgentToolContext;
      return tool.execute(input, toolContext);
    },
    run,
    runUntil: async (done, limitMs) => {
      for (let spent = 0; !done(); spent += 100) {
        if (spent >= limitMs) throw new Error(`still waiting after ${limitMs} ms`);
        await run(100);
      }
    },
    stop,
  };
}
