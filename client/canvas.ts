import { useRpc, useSubscription, useWorkspaceLayout, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canvasWatch, enableRpc, type CanvasState } from "../shared/rpc";
import { knownBrowsers, rememberedBrowser } from "./browsers";
import { canvasOnShow, CARD_PANEL, CHAT_PANEL, chatsOnScreen, followChat, PANEL_ID, putAway, shouldFollow, showCanvas, unwatchNewTabs, watchNewTabs, type FollowMark } from "./follow";

export { CARD_PANEL, PANEL_ID };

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

/** Where a plugin is drawn: the host's layout, as plugin props carry it. */
export interface HostLayout {
  compact: boolean;
  platform: "ios" | "android" | "web";
}

/** Panes sit side by side only in the desktop app and the web app, and only when wide enough. */
function sideBySide(host: HostLayout): boolean {
  return host.platform === "web" && !host.compact;
}

/**
 * The pill and the command, once the canvas is on: shows the chat's canvas beside it with the
 * focus on it (see showCanvas). Elsewhere the card opens as Paseo places it: over the chat on a phone.
 */
export function openCanvas(layout: PluginWorkspaceLayout, agentId: string, boardUrl: string | null, host: HostLayout): void {
  if (!sideBySide(host) || !showCanvas(layout, agentId, boardUrl)) layout.open({ panelId: PANEL_ID, params: { agentId } }, { placement: { type: "beside" } });
}

/**
 * While this chat is visible, the pane beside it is this chat's canvas, or none (see follow.ts):
 * planned again when the chat takes focus, when its canvas is turned off or put away, and when the
 * chats on screen change. Only once the daemon has said whether its canvas is on, and only where
 * panes sit side by side.
 */
export function useFollowChat(workspaceId: string, agentId: string, state: CanvasState | null, host: HostLayout): void {
  const layout = useWorkspaceLayout(workspaceId);
  const boardUrl = state?.boardUrl ?? null;
  const chatTabId = useWorkspaceLayout(workspaceId, (layoutState) => {
    const focused = layoutState.tabs.find((tab) => tab.id === layoutState.focusedTabId);
    return focused?.panelId === CHAT_PANEL && focused.params.agentId === agentId ? focused.id : null;
  });
  const onShow = useWorkspaceLayout(workspaceId, (layoutState) => {
    const focused = layoutState.tabs.find((tab) => tab.id === layoutState.focusedTabId);
    if (focused?.panelId !== CHAT_PANEL || focused.params.agentId !== agentId) return false;
    const ownBrowser = boardUrl ? rememberedBrowser(agentId, boardUrl) : null;
    return canvasOnShow(layoutState, { agentId, chatTabId: focused.id, cardPanelId: CARD_PANEL, boardBrowsers: knownBrowsers(), ownBrowser }) !== null;
  });
  const screen = useWorkspaceLayout(workspaceId, chatsOnScreen);
  const latest = useRef(state);
  latest.current = state;
  const known = state !== null;
  const off = state?.phase === "off";
  const enabled = sideBySide(host);
  const followed = useRef<FollowMark | null>(null);
  // Paseo freezes a hidden chat. Shown again, it is followed afresh: what its pill saw last may be long gone.
  const [shown, setShown] = useState(0);
  useLayoutEffect(() => {
    setShown((times) => times + 1);
    return () => {
      followed.current = null;
    };
  }, []);
  useEffect(() => {
    const current = latest.current;
    const last = followed.current;
    const now = enabled && chatTabId && current ? { tabId: chatTabId, off, onShow, screen } : null;
    followed.current = now;
    if (enabled) watchNewTabs(layout);
    else unwatchNewTabs(layout);
    if (!now || !current || !shouldFollow(last, now)) return;
    followChat(layout, { agentId, chatTabId: now.tabId, boardUrl: current.boardUrl, off: current.phase === "off", focusAfter: now.tabId, putAway: putAway(last, now) });
  }, [layout, agentId, chatTabId, onShow, screen, known, off, enabled, shown]);
}
