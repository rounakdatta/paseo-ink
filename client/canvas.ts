import { useRpc, useSubscription, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { canvasWatch, enableRpc, type CanvasState } from "../shared/rpc";

export const PANEL_ID = "canvas";

/**
 * The chat's canvas, live; null until the daemon answers. A dropped or failed subscription (a
 * plugin restart, a reconnect) is opened again, waiting longer each time up to a minute.
 */
export function useCanvas(agentId: string): { state: CanvasState | null; failed: boolean } {
  const [state, setState] = useState<CanvasState | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Failures in a row: the wait grows with them and starts over once the subscription is live. */
  const [failures, setFailures] = useState(0);
  const status = useSubscription(canvasWatch, { agentId, attempt }, setState);
  const down = status.status === "error" || status.status === "closed";
  useEffect(() => {
    if (status.status === "live") setFailures(0);
  }, [status.status]);
  useEffect(() => {
    if (!down) return;
    const timer = setTimeout(() => {
      setFailures((n) => n + 1);
      setAttempt((n) => n + 1);
    }, Math.min(60_000, 2_000 * 2 ** Math.min(failures, 5)));
    return () => clearTimeout(timer);
  }, [down, attempt, failures]);
  return { state, failed: down };
}

export function useEnable() {
  return useRpc(enableRpc);
}

/** Opens the canvas pane beside the chat. On desktop it hands over to Paseo's browser. */
export function openCanvasPane(layout: PluginWorkspaceLayout, agentId: string): void {
  layout.open({ panelId: PANEL_ID, params: { agentId } }, { placement: { type: "beside" } });
}

// --- Which browser tab shows which chat's board ------------------------------------------
// Remembered per app (localStorage on desktop, memory elsewhere) with the board it was opened for,
// so a second tap on the pill brings back the same tab, and a new board never reuses the old one's.

declare const globalThis: { localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } };

interface Remembered {
  browserId: string;
  boardUrl: string;
}

const memory = new Map<string, Remembered>();
const KEY = "paseo-ink.browser-tabs";

function readAll(): Record<string, Remembered> {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as Record<string, unknown>;
    const entries = Object.entries(raw).filter(
      (entry): entry is [string, Remembered] =>
        typeof (entry[1] as Remembered)?.browserId === "string" && typeof (entry[1] as Remembered)?.boardUrl === "string",
    );
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

/** The browser tab that showed this chat's board, if it was this board. */
export function rememberedBrowser(agentId: string, boardUrl: string): string | null {
  const entry = memory.get(agentId) ?? readAll()[agentId];
  return entry && entry.boardUrl === boardUrl ? entry.browserId : null;
}

export function rememberBrowser(agentId: string, browserId: string, boardUrl: string): void {
  const entry = { browserId, boardUrl };
  memory.set(agentId, entry);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ ...readAll(), [agentId]: entry }));
  } catch {
    // Memory alone is enough for this run of the app.
  }
}
