// Ink's agent API (https://get.ink/start). Each board is written with its own token, which
// never leaves this process: agents call the plugin's tools, and the tools call Ink.

export interface InkBoard {
  id: string;
  url: string;
  status: string;
}

/**
 * What one caller may do with a board, as Ink's /access answers it. Asked without a token it is
 * a stranger's view; with the board's token, the owner's. Fields Ink leaves out are null.
 */
export interface InkAccess {
  status: string | null;
  visibility: string | null;
  canRead: boolean | null;
  published: boolean | null;
  anonymous: boolean | null;
  code: boolean | null;
}

/**
 * A question pinned on a board, as Ink sends it (seen 18 Dec 2026): `{id, question, status,
 * createdBy, createdAt, anchor, region, covered, context}`, with `createdAt` in epoch ms.
 */
export interface InkAsk {
  id: string;
  createdAt?: unknown;
  [key: string]: unknown;
}

export class InkError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Ink's own error code ("not_found", "unauthorized"…); null when the answer was not Ink's. */
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = "InkError";
  }

  /** Ink itself says the board does not exist (not a missing endpoint, not a proxy). */
  get boardMissing(): boolean {
    return this.status === 404 && this.code === "not_found" && !/no such endpoint/i.test(this.message);
  }

  /** Ink itself refused the caller (not a proxy or a firewall). */
  get refusedByInk(): boolean {
    return (this.status === 401 || this.status === 403) && this.code !== null;
  }
}

type Fetch = typeof fetch;

interface RequestOptions {
  token?: string;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  accept?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const TOKEN = /^inks_[A-Za-z0-9_-]{8,200}$/;
const ASK_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Board tokens never belong in a message, whatever went wrong. */
export function scrub(text: string): string {
  return text.replace(/inks_[A-Za-z0-9_-]+/g, "inks_…");
}

export class Ink {
  private primitivesCache: { at: number; value: unknown } | null = null;

  constructor(
    readonly base = "https://get.ink",
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  boardUrl(boardId: string): string {
    return `${this.base}/board/${boardId}`;
  }

  async createBoard(title: string): Promise<{ board: InkBoard; token: string }> {
    const body = (await this.json("POST", "/api/v1/boards", { body: { title: title.slice(0, 120) } })) as {
      board?: Partial<InkBoard>;
      token?: unknown;
    };
    const id = body.board?.id;
    if (typeof id !== "string" || !/^brd_[A-Za-z0-9]+$/.test(id) || typeof body.token !== "string" || !TOKEN.test(body.token)) {
      throw new InkError("Ink did not return a board and a token", 502);
    }
    return {
      board: { id, url: this.boardUrl(id), status: typeof body.board?.status === "string" ? body.board.status : "unclaimed" },
      token: body.token,
    };
  }

  /** Without a token: what a stranger holding the link may do. With it: the owner's view. */
  async access(boardId: string, token?: string): Promise<InkAccess> {
    const body = (await this.json("GET", `/api/v1/boards/${enc(boardId)}/access`, { token, timeoutMs: 10_000 })) as Record<string, unknown>;
    const flag = (key: string) => (typeof body[key] === "boolean" ? (body[key] as boolean) : null);
    return {
      status: typeof body.status === "string" ? body.status : null,
      visibility: typeof body.visibility === "string" ? body.visibility : null,
      canRead: flag("canRead"),
      published: flag("published"),
      anonymous: flag("anonymous"),
      code: flag("code"),
    };
  }

  async read(boardId: string, token: string, options: { format?: "outline" | "json"; geometry?: boolean } = {}): Promise<string> {
    const query = new URLSearchParams();
    if (options.format === "json") query.set("format", "json");
    if (options.geometry) query.set("geometry", "true");
    const suffix = query.size ? `?${query}` : "";
    const response = await this.request("GET", `/api/v1/boards/${enc(boardId)}${suffix}`, { token });
    return response.text();
  }

  async readJson(boardId: string, token: string): Promise<unknown> {
    return JSON.parse(await this.read(boardId, token, { format: "json" }));
  }

  async write(boardId: string, token: string, input: { summary?: string; ops: unknown[] }): Promise<unknown> {
    return this.json("POST", `/api/v1/boards/${enc(boardId)}/tx`, { token, body: input, timeoutMs: 60_000 });
  }

  /** Every primitive with its JSON Schema. Cached for an hour: it changes with Ink's releases. */
  async primitives(): Promise<unknown> {
    if (this.primitivesCache && Date.now() - this.primitivesCache.at < 3_600_000) return this.primitivesCache.value;
    const value = await this.json("GET", "/api/v1/primitives", {});
    this.primitivesCache = { at: Date.now(), value };
    return value;
  }

  /** Long-polls the board's open asks (Ink holds the call up to `waitSeconds`). */
  async asks(boardId: string, token: string, since: number, waitSeconds: number, signal?: AbortSignal): Promise<{ asks: InkAsk[]; now: number }> {
    const path = `/api/v1/boards/${enc(boardId)}/asks?status=open&wait=${waitSeconds}&since=${since}`;
    const body = (await this.json("GET", path, { token, signal, timeoutMs: (waitSeconds + 15) * 1000 })) as {
      asks?: unknown;
      now?: unknown;
    };
    const asks = Array.isArray(body.asks) ? body.asks.filter((a): a is InkAsk => typeof (a as InkAsk)?.id === "string" && ASK_ID.test((a as InkAsk).id)) : [];
    return { asks, now: typeof body.now === "number" ? body.now : Date.now() };
  }

  async answerAsk(boardId: string, token: string, askId: string, responseIds: string[]): Promise<unknown> {
    return this.json("POST", `/api/v1/boards/${enc(boardId)}/asks/${enc(askId)}/answer`, { token, body: { responseIds } });
  }

  private async json(method: string, path: string, options: RequestOptions): Promise<unknown> {
    const response = await this.request(method, path, { ...options, accept: "application/json" });
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new InkError(`Ink answered ${path.split("?")[0]} with something that is not JSON`, 502);
    }
  }

  private async request(method: string, path: string, options: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { accept: options.accept ?? "text/plain, application/json" };
    if (options.token !== undefined) {
      if (!TOKEN.test(options.token)) throw new InkError("This board's token is malformed", 0);
      headers.authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
        redirect: "error",
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const reason = timeout.aborted ? "timed out" : error instanceof Error ? error.message : String(error);
      throw new InkError(scrub(`Could not reach Ink (${reason})`), 0);
    }
    if (!response.ok) {
      const { message, code } = await describeFailure(response);
      throw new InkError(scrub(message), response.status, code);
    }
    return response;
  }
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

/** Ink's errors name the failing operation and how to fix it; keep all of that for the agent. */
async function describeFailure(response: Response): Promise<{ message: string; code: string | null }> {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown; op?: unknown; fix?: unknown };
    const code = typeof body.error === "string" ? body.error : null;
    const parts = [typeof body.message === "string" ? body.message : code ?? `HTTP ${response.status}`];
    if (typeof body.op === "number") parts.push(`(operation ${body.op})`);
    if (typeof body.fix === "string") parts.push(body.fix);
    return { message: parts.join(" "), code };
  } catch {
    return { message: `HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ""}`, code: null };
  }
}
