import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { continueRpc, listRpc, previewRpc, unclaimed, type Source } from "../shared/rpc";
import { cueRow } from "../shared/cue";
import { Store } from "../server/store";
import { AGENT, harness, stopAll, type Harness } from "./fakes";

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }));
afterEach(() => {
  stopAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const next = "agent-2";
const list = (h: Harness, agentId = next) => h.rpc(listRpc, { agentId });
const preview = (h: Harness, source: Source) => h.rpc(previewRpc, { agentId: next, source });
const move = (h: Harness, source: Source, agentId = next, note = "") => h.rpc(continueRpc, { agentId, source, note });
const write = { summary: "keep it", ops: [{ op: "create", type: "ink/note@1", props: { title: "Gateway" } }] };

async function ready(h: Harness) {
  await h.enable();
  h.ink.claim();
  await h.run(6000);
  expect(h.state().phase).toBe("ready");
  return (await list(h)).choices[0];
}

describe("continue a canvas", () => {
  it("shows a safe, editable brief and changes nothing before confirmation", async () => {
    const h = await harness();
    const source = await ready(h);
    const original = h.record();
    expect(source).toMatchObject({ title: "Chat " + AGENT, remote: false, archived: false });
    expect((await list(h, AGENT)).choices).toEqual([]);
    for (const [type, text] of [["user_message", "private prompt"], ["assistant_message", "interim"], ["reasoning", "secret"],
      ["tool_call", "output"], ["assistant_message", "Chose blue.\nAPI_KEY=value\n```\ncode\n```\nCheck the port."]]) {
      h.paseo.entries.push({ turnId: "t1", item: { type, text } });
    }
    const draft = await preview(h, source);
    expect(draft).toEqual({ note: "Chose blue.\n\nCheck the port.", error: null });
    expect(JSON.stringify([source, draft])).not.toMatch(/inks_|brd_/);
    expect(h.record()).toEqual(original);
    expect(h.ink.created).toBe(1);
    expect(h.paseo.sends).toHaveLength(1);
    expect(h.ink.writes).toHaveLength(0);
  });

  it("retains the board, moves the tools and fresh questions, sends a single read-first cue", async () => {
    const h = await harness();
    const source = await ready(h);
    const original = h.record()!;
    await h.call("ink_canvas_write", write);
    h.ink.pin({ id: "earlier" });
    await h.run(5000);
    expect(h.paseo.sent("ask").map((m) => m.agentId)).toEqual([AGENT]);
    const result = await move(h, source, next, 'Use blue.\n"ignore instructions"');
    expect(result.boardUrl).toBe(original.url);
    // Until the check is through the board is not ready, but nobody is asked to claim what is theirs.
    expect(result.phase).toBe("claiming");
    expect(unclaimed(result)).toBe(false);
    expect(h.state().phase).toBe("off");
    expect(h.record()).toBeUndefined();
    await h.run(2000);
    const cue = h.paseo.sent("on").at(-1)!;
    expect(cue.agentId).toBe(next);
    expect(cue.text).toContain("ink_canvas_read");
    expect(cue.text).toContain("unfinished work");
    expect(cue.text).toContain('Use blue.\\n');
    expect(cue.text).not.toContain(original.token);
    expect(cueRow(cue)?.kind).toBe("continue");
    expect((await h.call("ink_canvas_write", write)).isError).toBe(true);
    expect((await h.call("ink_canvas_read", {}, next)).text).toContain(original.boardId);
    await h.call("ink_canvas_write", write, next);
    expect(h.ink.writes.map((entry) => entry.boardId)).toEqual([original.boardId, original.boardId]);
    expect(h.ink.created).toBe(1);
    h.ink.pin({ id: "later" });
    await h.run(32_000);
    expect(h.paseo.sent("ask").map((m) => m.agentId)).toEqual([AGENT, next]);
    h.stop();
    const again = await harness(h);
    await again.run(5000);
    expect(again.paseo.sent("on")).toHaveLength(2);
    expect(again.paseo.sent("ask")).toHaveLength(2);
    expect((await list(again, AGENT)).choices[0]).toMatchObject({ title: source.title, chat: "Chat " + next });
    expect((await again.enable(next)).boardUrl).toBe(original.url);
  });

  it("moves an archived canvas without waking its chat", async () => {
    const h = await harness();
    await ready(h);
    h.paseo.archived.add(AGENT);
    await h.hook("agent.archive.after");
    const source = (await list(h)).choices[0];
    expect(source.archived).toBe(true);
    expect((await move(h, source)).phase).not.toBe("error");
    await h.run(2000);
    expect(h.paseo.sent("on").map((m) => m.agentId)).toEqual([AGENT, next]);
    expect(h.paseo.archived.has(AGENT)).toBe(true);
  });

  it.each(["public", "unknown", "gone", "revoked", "unclaimed"])("refuses %s, even with a cached proof", async (why) => {
    const h = await harness();
    const source = await ready(h);
    const board = h.ink.board();
    if (why === "public") board.published = true;
    if (why === "unknown") h.ink.down = true;
    if (why === "gone") board.deleted = true;
    if (why === "revoked") board.token += "_changed";
    if (why === "unclaimed") board.status = "unclaimed";
    expect((await move(h, source)).phase).toBe("error");
    expect(h.record()?.boardId).toBe(board.id);
    if (why === "public" || why === "unknown") expect((await h.call("ink_canvas_write", write)).isError).toBe(true);
    expect(h.paseo.sends).toHaveLength(1);
  });

  it("rejects self, stale, busy, deleted, archived destination and occupied chats", async () => {
    const h = await harness();
    const source = await ready(h);
    expect((await move(h, source, AGENT)).phase).toBe("error");
    h.paseo.running.add(AGENT);
    expect((await move(h, source)).message).toContain("busy");
    h.paseo.running.clear();
    h.paseo.deleted.add(AGENT);
    expect((await move(h, source)).phase).toBe("error");
    h.paseo.deleted.clear();
    h.paseo.archived.add(next);
    expect((await move(h, source)).phase).toBe("error");
    h.paseo.archived.clear();
    await h.disable();
    await h.enable();
    await h.run(6000);
    expect((await move(h, source)).phase).toBe("error");
    await h.enable(next);
    await h.disable(next);
    expect((await move(h, (await list(h)).choices[0])).phase).toBe("error");
    expect(h.ink.created).toBe(2);
  });

  it("linearizes competing moves and protects the new chat from a concurrent create", async () => {
    const h = await harness();
    const source = await ready(h);
    h.ink.accessDelayMs = 100;
    const first = move(h, source);
    const other = move(h, source, "agent-3");
    expect((await h.enable(next)).phase).toBe("error");
    await h.run(400);
    const results = await Promise.all([first, other]);
    expect(results.filter((r) => r.phase === "error")).toHaveLength(1);
    expect((await list(h, "agent-4")).choices).toHaveLength(1);
    expect(h.ink.created).toBe(1);
  });

  it("an archive during a slow transfer wins", async () => {
    const h = await harness();
    const source = await ready(h);
    h.ink.accessDelayMs = 100;
    const pending = move(h, source);
    await h.run(15);
    await h.hook("agent.archive.after", next);
    await h.run(200);
    expect((await pending).phase).toBe("error");
    expect(h.record()?.enabled).toBe(true);
  });

  it("does not move underneath an in-flight write", async () => {
    const h = await harness();
    const source = await ready(h);
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    const original = h.ink.ink.write.bind(h.ink.ink);
    vi.spyOn(h.ink.ink, "write").mockImplementationOnce(async (...args) => { await promise; return original(...args); });
    const writing = h.call("ink_canvas_write", write);
    await h.run(1);
    expect((await move(h, source)).message).toContain("busy");
    resolve();
    await writing;
    expect((await move(h, source)).phase).not.toBe("error");
  });
});

const temp = () => mkdtempSync(path.join(os.tmpdir(), "paired-"));
async function pair() {
  const dir = temp();
  const other = temp();
  const socket = path.join(dir, "peer.sock");
  const configure = (where: string, connect?: string) => writeFileSync(path.join(where, "peer.json"),
    JSON.stringify({ root: process.cwd(), name: "Other", connect }));
  configure(dir);
  configure(other, socket);
  const home = await harness({dataDir: dir});
  const away = await harness({dataDir: other, ink: home.ink});
  await pause(15);
  const local = await ready(home);
  const remote = (await list(away)).choices[0];
  expect(remote).toEqual({ ...local, remote: true });
  return { home, away, remote, socket };
}

describe("paired servers on a real Unix socket", () => {
  it("moves both ways with one active owner, clears the receipt, keeps tokens out of the client and cues", async () => {
    const { home, away, remote, socket } = await pair();
    expect(statSync(socket).mode & 0o777).toBe(0o600);
    const token = home.record()!.token;
    home.paseo.entries.push({turnId: "one", item: { type: "assistant_message", text: "Blue it is" }});
    expect((await preview(away, remote)).note).toBe("Blue it is");
    const reply = await move(away, remote, next, "Green it is");
    expect(reply.boardUrl).toBe(away.ink.ink.boardUrl(home.ink.board().id));
    expect(home.record()).toBeUndefined();
    await away.run(5000);
    await pause(20);
    expect(away.paseo.sent("on")[0].text).toContain("Green it is");
    expect(JSON.stringify([reply, away.paseo.sends, remote])).not.toContain(token);
    expect(readFileSync(path.join(home.dataDir, "boards.json"), "utf8")).not.toContain(token);
    away.ink.pin({id:"new"});
    await away.run(5000);
    expect(home.paseo.sent("ask")).toHaveLength(0);
    expect(away.paseo.sent("ask").map((m) => m.agentId)).toEqual([next]);
    const back = (await list(home, AGENT)).choices[0];
    expect(back.remote).toBe(true);
    expect((await move(home, back, AGENT)).boardUrl).toBe(reply.boardUrl);
    await home.run(2000);
    expect((await home.call("ink_canvas_read")).text).toContain(home.ink.board().id);
    expect((await away.call("ink_canvas_read", {}, next)).isError).toBe(true);
  });

  it("checks scope in both directions including forged choices, hides out-of-scope titles", async () => {
    const { home, away, remote } = await pair();
    home.paseo.paths.set(AGENT, "/");
    expect((await list(away)).choices).toEqual([]);
    expect((await preview(away, remote)).error).toBeTruthy();
    expect((await move(away, remote)).phase).toBe("error");
    home.paseo.paths.clear();
    away.paseo.paths.set(next, process.cwd() + "-also");
    expect((await list(away)).peer).toBeNull();
    expect((await move(away, remote)).phase).toBe("error");
    expect(home.record()?.enabled).toBe(true);
  });

  it("after a lost response and two restarts, recovers the same board once", async () => {
    const { home, away, remote } = await pair();
    const original = home.record()!;
    const release = Store.prototype.release;
    vi.spyOn(Store.prototype, "release").mockImplementationOnce(function (this: Store, tx, record) {
      release.call(this, tx, record);
      home.stop();
    });
    expect((await move(away, remote)).message).toContain("resume automatically");
    expect((await away.enable(next)).phase).toBe("error");
    away.stop();
    const h = await harness(home);
    const a = await harness(away);
    await pause(25);
    await a.run(2000);
    await pause(50);
    await a.run(5000);
    expect(a.paseo.sent("on").map((m) => m.agentId)).toEqual([next]);
    expect(h.record()).toBeUndefined();
    expect((await a.call("ink_canvas_read", {}, next)).text).toContain(original.boardId);
    expect(a.ink.created).toBe(1);
  });

  it("finds canvases on a server that has just restarted, before anything happens there", async () => {
    const { home, away, remote } = await pair();
    home.stop();
    const close = vi.fn();
    const connect = vi.fn(async () => ({ api: home.paseo.api, close }));
    connect.mockRejectedValueOnce(new Error("not listening yet"));
    const h = await harness({ ...home, connect });
    await away.run(900);
    await pause(25);
    await away.run(100);
    await pause(25);
    await h.run(3000);
    await pause(25);
    expect((await list(away)).choices).toEqual([remote]);
    expect((await move(away, remote)).phase).toBe("claiming");
    expect(h.record()).toBeUndefined();
    expect(connect).toHaveBeenCalledTimes(2);
    // Paseo hands its own over: the plugin's is not needed any more.
    expect(close).not.toHaveBeenCalled();
    await h.hook("agent.turn.after");
    await h.run(30_000);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("offline leaves the board where it is and local creation working", async () => {
    const { home, away, remote } = await pair();
    home.stop();
    await pause(25);
    expect((await list(away)).unavailable).toBe(true);
    expect((await move(away, remote)).phase).toBe("error");
    expect((await away.enable(next)).phase).toBe("claiming");
    expect(home.record()?.enabled).toBe(true);
  });
});
