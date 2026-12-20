// The canvas follows the chat. Each chat has its own board, so when a chat takes focus, the pane
// showing a canvas brings that chat's board to the front, or the card saying its canvas is off. A
// pane showing anything else is left alone, and so is the chat's own pane.

import type { PluginLayoutTab, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";

export const CHAT_PANEL = "paseo/agent";
export const BROWSER_PANEL = "paseo/browser";

export interface FollowInput {
  /** The chat that just took focus, and its tab. */
  agentId: string;
  chatTabId: string;
  /** Our canvas card's panel, qualified: "ink/canvas". */
  cardPanelId: string;
  /** Browser tabs (their `browserId`) known to show some chat's board. */
  boardBrowsers: ReadonlySet<string>;
  /** This chat's board browser tab, when its canvas is on and one was opened for the current board. */
  ownBrowser: string | null;
  off: boolean;
}

export type FollowStep =
  | { type: "none" }
  /** Bring this tab to the front of the pane, moving it there first if it is elsewhere. */
  | { type: "show"; tabId: string; paneId: string }
  /** Open the chat's canvas card in the pane: it says the canvas is off, or opens the board. */
  | { type: "open"; paneId: string };

export function planFollow(state: PluginWorkspaceLayoutState, input: FollowInput): FollowStep {
  const tab = (id: string | null) => (id === null ? undefined : state.tabs.find((candidate) => candidate.id === id));
  const chat = tab(input.chatTabId);
  if (!chat?.paneId) return { type: "none" };
  const isCanvas = (candidate: PluginLayoutTab | undefined) =>
    candidate !== undefined &&
    (candidate.panelId === input.cardPanelId ||
      (candidate.panelId === BROWSER_PANEL && typeof candidate.params.browserId === "string" && input.boardBrowsers.has(candidate.params.browserId)));
  const pane = state.panes.find((candidate) => candidate.kind === "main" && candidate.id !== chat.paneId && isCanvas(tab(candidate.activeTabId)));
  if (!pane) return { type: "none" };
  const front = tab(pane.activeTabId)!;

  if (!input.off && input.ownBrowser) {
    const own = state.tabs.find((candidate) => candidate.panelId === BROWSER_PANEL && candidate.params.browserId === input.ownBrowser);
    if (own) {
      // Already on show, here or in a pane of its own: moving it could close that pane.
      const shown = state.panes.some((candidate) => candidate.kind === "main" && candidate.id !== chat.paneId && candidate.activeTabId === own.id);
      return shown ? { type: "none" } : { type: "show", tabId: own.id, paneId: pane.id };
    }
  }
  if (front.panelId === input.cardPanelId && front.params.agentId === input.agentId) return { type: "none" };
  return { type: "open", paneId: pane.id };
}

/** Carries out a step and gives the focus back to the chat. Layout commands that fail change nothing. */
export function runFollow(layout: PluginWorkspaceLayout, step: FollowStep, open: (paneId: string) => { paneId: string | null; tabId: string }, chatTabId: string): void {
  if (step.type === "none") return;
  try {
    if (step.type === "show") {
      if (layout.get().tabs.find((candidate) => candidate.id === step.tabId)?.paneId !== step.paneId) {
        layout.move(step.tabId, { type: "pane", paneId: step.paneId });
      }
      layout.focus(step.tabId);
    } else {
      // An open card stays where it is: bring it to the pane that shows the canvas.
      const card = open(step.paneId);
      if (card.paneId !== step.paneId) layout.move(card.tabId, { type: "pane", paneId: step.paneId });
    }
  } catch {
    // The workspace changed under us; the chat keeps the focus below.
  }
  try {
    layout.focus(chatTabId);
  } catch {
    // The workspace is gone from this client.
  }
}
