import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import type { PluginHookContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { ChoiceSchema, MAX_NOTE, PreviewSchema, type Choice, type Choices, type Source } from "../shared/rpc";
import { scrub, type Ink } from "./ink";
import { link, type PeerConfig, type Respond } from "./peer";
import type { BoardRecord, Incoming, Store } from "./store";

type Api = PluginHookContext["paseo"];
type Agent = NonNullable<Awaited<ReturnType<ReturnType<Api["agents"]["ref"]>["refresh"]>>>["agent"];
const stale = "This canvas has changed. Open the list again.";
const busy = "The previous chat is busy. Try again when it has finished.";
const offline = "The other server is unavailable. Try again when it reconnects.";
const occupied = "This chat already has a canvas. Choose an empty chat.";
const invalid = "Choose a chat that is still available.";
const notPrivate = "Ink could not confirm private access. The canvas has stayed where it was.";
const carrying = "Waiting for the other server. The transfer will resume automatically.";

// Only these fields cross the private link. In particular, never trust a peer to
// choose the URL we open or to supply a privacy proof, a prompt or an ask cursor.
const Parcel = z.object({
  boardId: z.string().regex(/^brd_[a-zA-Z0-9]+$/).max(150),
  token: z.string().regex(/^inks_[A-Za-z0-9_-]{8,200}$/),
  project: z.string().max(180),
  createdAt: z.string(),
  claimedAt: z.string().optional(),
  forwardedAsks: z.array(z.string().max(80)).max(300).optional(),
});
const Result = z.union([z.object({ error: z.string().max(240) }), z.object({ parcel: Parcel })]);

const label = (s: string) => scrub(s).replace(/[\x00-\x1f]/g, " ").trim().slice(0, 180);
const agentBusy = (agent: Agent) => !!agent.activeTurn || agent.status === "running";

// Do not move a transcript. Offer a small, editable excerpt from final replies.
// Drop code, likely credentials and opaque strings before showing a preview.
export function excerpt(text: string): string {
  return scrub(text.replace(/```[\s\S]*?(?:```|$)/g, ""))
    .split("\n")
    .filter((line) => !/password|passphrase|secret|token|authorization|api[-_ ]?key|private key|[a-z0-9_+/-]{36,}/i.test(line))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_NOTE);
}

async function brief(api: Api, id: string): Promise<string> {
  const page = await api.agents.ref(id).timeline.refetch({ direction: "tail", limit: 48 });
  if (page.error) return "";
  // Keep the last assistant message per turn, never user prompts, reasoning or tool output.
  const replies = new Map<string, string>();
  for (const { item, turnId } of page.entries) {
    if (item.type === "assistant_message") replies.set(turnId ?? "latest", item.text);
  }
  return [...replies.values()].reverse().slice(0, 3).map(excerpt).filter(Boolean).join("\n\n").slice(0, MAX_NOTE);
}

interface Options {
  dir: string;
  config: PeerConfig | null;
  api(): Api | null;
  store: Store;
  ink: Ink;
  verify(record: BoardRecord): Promise<boolean>;
  working(id: string): boolean;
  detached(id: string): void;
  attached(id: string): void;
}

export function handoffs({ dir, config, api, store, ink, verify, working, detached, attached }: Options) {
  let stopped = false;
  const moving = new Set<string>();
  const cancelled = new Set<string>();
  const blocked = (id: string) => moving.has(id) || store.pending().some((job) => job.agentId === id);
  const agent = async (id: string) => (await api()?.agents.ref(id).refresh())?.agent;
  const allowed = (chat?: Agent) => {
    if (!config || !chat?.cwd) return false;
    try {
      const root = realpathSync(config.root);
      const cwd = realpathSync(chat.cwd);
      return root !== "/" && (cwd === root || cwd.startsWith(root + path.sep));
    } catch { return false; }
  };
  const valid = (source: Source) => {
    const board = store.get(source.agentId);
    return board?.epoch === source.epoch && board.phase === "ready" && board.claimedAt ? board : null;
  };

  const local = async (remote: boolean) => {
    const rows: Choice[] = [];
    let unavailable = !api();
    for (const record of store.all()) {
      const { agentId, epoch } = record;
      if (!valid({ agentId, epoch, remote })) continue;
      try {
        const chat = await agent(agentId);
        if (!chat || (remote && !allowed(chat))) continue;
        const title = label(chat.title || "") || "Untitled chat";
        rows.push({
          agentId, epoch, remote, chat: title, title: record.project || title,
          busy: agentBusy(chat), archived: !!chat.archivedAt, updated: chat.updatedAt || record.createdAt,
        });
      } catch { unavailable = true; }
    }
    return { choices: rows, unavailable };
  };

  async function previewHere(source: Source, remote: boolean) {
    if (!valid(source)) return { note: "", error: stale };
    const chat = await agent(source.agentId);
    if (!chat || !valid(source) || (remote && !allowed(chat))) return { note: "", error: stale };
    if (agentBusy(chat)) return { note: "", error: busy };
    const note = await brief(api()!, source.agentId).catch(() => "");
    return valid(source) ? { note, error: null } : { note: "", error: stale };
  }

  // Check at the time of the move, even for a board whose regular proof is still fresh.
  // Read with the token too. A stranger being refused says nothing about a revoked token.
  async function prepare(source: Source, remote: boolean) {
    const record = valid(source);
    if (!record || blocked(source.agentId)) return { error: stale } as const;
    const chat = await agent(source.agentId);
    if (!chat || (remote && !allowed(chat))) return { error: stale } as const;
    if (agentBusy(chat) || working(source.agentId)) return { error: busy } as const;
    if (!await verify(record)) return { error: notPrivate } as const;
    try {
      await ink.read(record.boardId, record.token, {});
    } catch {
      return { error: notPrivate } as const;
    }
    const latest = await agent(source.agentId);
    if (!latest || (remote && !allowed(latest))) return { error: stale } as const;
    if (agentBusy(latest)) return { error: busy } as const;
    const now = valid(source);
    if (stopped || !now || blocked(source.agentId)) return { error: stale } as const;
    if (working(source.agentId)) return { error: busy } as const;
    return { board: { ...now, project: now.project || label(chat.title || "") || "Untitled chat" } } as const;
  }

  // Repeat a lost reply with the same parcel. A different destination cannot
  // claim it because release removes the old owner in the same file rename.
  const take = async (source: Source, tx: string) => {
    const sent = store.sent(tx);
    if (sent) return { parcel: Parcel.parse(sent) };
    if (!api()) throw new Error(offline);
    const result = await prepare(source, true);
    if (!result.board) return { error: result.error };
    if (!valid(source) || stopped || working(source.agentId)) return { error: stale };
    const parcel = Parcel.parse(result.board);
    store.release(tx, result.board);
    detached(source.agentId);
    return { parcel };
  };
  // A timeout can overlap the original request. Never report a rejection while
  // the first request could still commit the very same transfer.
  const pending = new Map<string, ReturnType<typeof take>>();
  const respond: Respond = async (query) => {
    if (query.op === "list") return local(true);
    if (query.op === "preview") return previewHere(query.source, true);
    if (query.op === "ack") {
      store.acknowledge(query.tx);
      return true;
    }
    const { tx, source } = query;
    const inFlight = pending.get(tx);
    if (inFlight) return inFlight;
    const run = take(source, tx).finally(() => pending.delete(tx));
    pending.set(tx, run);
    return run;
  };
  const peer = config ? link(dir, config, respond) : null;

  async function list(id: string): Promise<Choices> {
    const [chat, here] = await Promise.all([agent(id), local(false)]);
    const result: Choices = { ...here, choices: here.choices.filter((c) => c.agentId !== id), peer: null };
    if (config && peer && allowed(chat)) {
      result.peer = config.name;
      try {
        const reply = z.object({ choices: z.array(ChoiceSchema), unavailable: z.boolean() }).parse(await peer.request({ op: "list" }));
        result.choices.push(...reply.choices.map((c) => ({ ...c, remote: true })));
        result.unavailable ||= reply.unavailable;
      } catch { result.unavailable = true; }
    }
    result.choices.sort((a, b) => b.updated.localeCompare(a.updated));
    return result;
  }

  async function preview(id: string, source: Source) {
    if (!source.remote) return previewHere(source, false);
    if (!peer || !allowed(await agent(id))) return { note: "", error: invalid };
    try { return PreviewSchema.parse(await peer.request({ op: "preview", source })); }
    catch { return { note: "", error: offline }; }
  }

  const receive = (job: Incoming, parcel: z.infer<typeof Parcel>, enabled = true): BoardRecord => ({
    ...parcel, url: ink.boardUrl(parcel.boardId), title: "Paseo canvas", agentId: job.agentId,
    handover: scrub(job.note.trim()), enabled, epoch: randomUUID(), phase: enabled ? "claiming" : "ready",
  });

  async function collect(job: Incoming): Promise<string | null> {
    if (!peer) return carrying;
    try {
      const result = Result.parse(await peer.request({ op: "take", source: job.source, tx: job.tx }));
      if (stopped) return carrying;
      if ("error" in result) {
        store.finish(job);
        return result.error;
      }
      const chat = await agent(job.agentId);
      if (stopped) return carrying;
      // If the destination went away in transit, keep the canvas safely off.
      const enabled = !job.cancelled && !cancelled.has(job.agentId) && !!chat && !chat.archivedAt && allowed(chat);
      store.finish(job, receive(job, result.parcel, enabled));
      attached(job.agentId);
      return enabled ? null : invalid;
    } catch { return carrying; }
  }

  async function move(agentId: string, source: Source, note: string): Promise<string | null> {
    if (blocked(agentId) || working(agentId) || store.get(agentId)) return occupied;
    moving.add(agentId);
    try {
      const chat = await agent(agentId);
      if (cancelled.has(agentId) || !chat || chat.archivedAt || stopped) return invalid;
      const job: Incoming = { agentId, source, note: scrub(note), tx: randomUUID() };
      if (source.remote) {
        if (!peer?.connected() || !allowed(chat)) return offline;
        store.begin(job);
        return await collect(job);
      }
      const result = await prepare(source, false);
      if (!result.board) return result.error;
      if (stopped || !valid(source) || working(source.agentId)) return stale;
      if (cancelled.has(agentId)) return invalid;
      store.move(source.agentId, receive(job, Parcel.parse(result.board)));
      detached(source.agentId);
      attached(agentId);
      return null;
    } finally {
      moving.delete(agentId);
      cancelled.delete(agentId);
    }
  }

  let recovering = false;
  async function resume() {
    if (!peer?.connected() || !api() || recovering || stopped) return;
    recovering = true;
    try {
      for (const job of store.pending()) {
        if (moving.has(job.agentId) || stopped) continue;
        moving.add(job.agentId);
        try { await collect(job); } finally { moving.delete(job.agentId); cancelled.delete(job.agentId); }
      }
      for (const tx of store.receiptIds()) {
        if (stopped) break;
        if (await peer.request({ op: "ack", tx }) === true && !stopped) store.forget(tx);
      }
    } catch { /* The same receipt is retried on the next tick. */ }
    finally { recovering = false; }
  }

  const cancel = (id: string) => {
    if (moving.has(id)) cancelled.add(id);
    const job = store.pending().find((job) => job.agentId === id);
    if (job) store.begin({ ...job, cancelled: true });
  };
  return { list, preview, move, blocked, resume, cancel, close() { stopped = true; peer?.close(); } };
}
