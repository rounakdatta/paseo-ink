// One board per chat, kept in a 0600 file beside the daemon's other plugin data. The board's
// token lives only here.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** `gone`: Ink no longer has the board; turning the canvas on makes a new one. */
export type BoardPhase = "claiming" | "ready" | "public" | "gone";

export interface BoardRecord {
  agentId: string;
  boardId: string;
  url: string;
  token: string;
  title: string;
  createdAt: string;
  /** Off keeps the board (it stays in the user's Ink account) and stops the agent using it. */
  enabled: boolean;
  /** Changes each time the canvas is turned on. The agent is told once per epoch. */
  epoch: string;
  phase: BoardPhase;
  claimedAt?: string;
  /** The epoch whose "the canvas is ready" message reached the chat. */
  toldEpoch?: string;
  /**
   * The last time Ink proved the board private, and in which epoch. Kept on disk so a short restart
   * is not a lapse; cleared when the board stops being private or the canvas is turned off.
   */
  provedAt?: number;
  provedEpoch?: string;
  /** Questions pinned before this moment (the proof that ended the last lapse) are not passed on. */
  asksFrom?: number;
  /** Ink's clock for the asks poll. */
  asksSince?: number;
  /** Asks already passed to the chat (the latest few hundred). */
  forwardedAsks?: string[];
}

interface FileShape {
  version: 1;
  boards: Record<string, BoardRecord>;
}

export const MAX_FORWARDED = 300;

export function defaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.PASEO_HOME || path.join(os.homedir(), ".paseo"), "plugin-data", "ink");
}

/** Records written by the first build: no epochs, and "told" was a time. */
function upgrade(record: BoardRecord & { toldAt?: string; tellTried?: string }): BoardRecord {
  const { toldAt, tellTried: _tellTried, ...rest } = record;
  const epoch = rest.epoch ?? "e0";
  return { ...rest, epoch, ...(toldAt && !rest.toldEpoch ? { toldEpoch: epoch } : {}) };
}

export class Store {
  private data: FileShape = { version: 1, boards: {} };
  private readonly file: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    this.file = path.join(dir, "boards.json");
    if (existsSync(this.file)) {
      chmodSync(this.file, 0o600);
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Partial<FileShape>;
      const boards: Record<string, BoardRecord> = {};
      for (const [agentId, record] of Object.entries(parsed.boards ?? {})) boards[agentId] = upgrade(record);
      this.data = { version: 1, boards };
    }
  }

  get(agentId: string): BoardRecord | null {
    return this.data.boards[agentId] ?? null;
  }

  all(): BoardRecord[] {
    return Object.values(this.data.boards);
  }

  put(record: BoardRecord): void {
    this.data.boards[record.agentId] = record;
    this.save();
  }

  update(agentId: string, patch: Partial<BoardRecord>): BoardRecord | null {
    const current = this.data.boards[agentId];
    if (!current) return null;
    const next = { ...current, ...patch };
    this.data.boards[agentId] = next;
    this.save();
    return next;
  }

  private save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }
}
