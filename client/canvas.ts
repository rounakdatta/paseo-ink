import { useRpc, useSubscription, useWorkspaceLayout, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { canvasWatch, enableRpc, type CanvasState } from "../shared/rpc";
import { knownBrowsers, rememberedBrowser } from "./browsers";
import { CHAT_PANEL, planFollow, runFollow } from "./follow";

export const PANEL_ID = "canvas";
/** The canvas card as the layout names it: the plugin's id, then the panel's. */
export const CARD_PANEL = `ink/${PANEL_ID}`;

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

/**
 * While this chat is visible: each time it takes focus, the pane showing a canvas switches to this
 * chat's (see follow.ts), once the daemon has said whether its canvas is on. Only then: a change
 * of state later (from another device, say) never rearranges the workspace. Never on a compact
 * layout, where only one pane is drawn.
 */
export function useFollowChat(workspaceId: string, agentId: string, state: CanvasState | null, compact: boolean): void {
  const layout = useWorkspaceLayout(workspaceId);
  const chatTabId = useWorkspaceLayout(workspaceId, (layoutState) => {
    const focused = layoutState.tabs.find((tab) => tab.id === layoutState.focusedTabId);
    return focused?.panelId === CHAT_PANEL && focused.params.agentId === agentId ? focused.id : null;
  });
  const latest = useRef(state);
  latest.current = state;
  const known = state !== null;
  /** The chat tab followed for its current focus. */
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const current = latest.current;
    if (!chatTabId) followed.current = null;
    if (!chatTabId || !current || compact || followed.current === chatTabId) return;
    followed.current = chatTabId;
    const step = planFollow(layout.get(), {
      agentId,
      chatTabId,
      cardPanelId: CARD_PANEL,
      boardBrowsers: knownBrowsers(),
      ownBrowser: current.boardUrl ? rememberedBrowser(agentId, current.boardUrl) : null,
      off: current.phase === "off",
    });
    runFollow(layout, step, (paneId) => layout.open({ panelId: PANEL_ID, params: { agentId } }, { placement: { type: "pane", paneId } }), chatTabId);
  }, [layout, agentId, chatTabId, known, compact]);
}
