// The canvas belongs to the chat. When a chat takes focus, the pane beside it shows that chat's
// board; a chat without a canvas on show (off, or put away by closing it) gets the whole width, and
// so does a new tab, a chat to be. A file or a terminal opened over a chat leaves its canvas there.
//
// Paseo cannot hide a pane, so the pane goes by closing the canvas tabs in it. A canvas the plugin
// closed that way comes back (its board loads again) when its chat takes focus again; one the user
// closed stays closed until the pill opens it. A canvas of another chat still on screen stays, a
// pane showing anything else is the user's, and the chat's own pane is left alone. In a workspace
// split into several panes the canvases share one pane, which shows the canvas of the chat in focus.

import type { PluginLayoutTab, PluginPane, PluginTabLocation, PluginTabPlacement, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { boardOwners, bringsBack, forgetChat, knownBrowsers, markRestore, markSeen, rememberedBrowser } from "./browsers";

export const CHAT_PANEL = "paseo/agent";
export const BROWSER_PANEL = "paseo/browser";
/** A new tab, and the new agent it becomes until its first message is sent. */
const NEW_TAB_PANEL = "paseo/new_tab";
const DRAFT_PANEL = "paseo/draft";
export const PANEL_ID = "canvas";
/** The canvas card as the layout names it: the plugin's id, then the panel's. */
export const CARD_PANEL = `ink/${PANEL_ID}`;

export interface FollowInput {
  /** The chat that took focus, and its tab. */
  agentId: string;
  chatTabId: string;
  /** Our canvas card's panel, qualified: "ink/canvas". */
  cardPanelId: string;
  /** Browser tabs (their `browserId`) known to show a board, old boards included. */
  boardBrowsers: ReadonlySet<string>;
  /** The chat whose current board each browser tab shows. */
  boardOwners: ReadonlyMap<string, string>;
  /** The browser tab opened for this chat's current board, if one was. */
  ownBrowser: string | null;
  /** The chat's canvas comes back now: the plugin put it away itself when the chat was left, or this app has never shown it. */
  bringBack: boolean;
  off: boolean;
  /** A tap on the pill, or the command: show the canvas, whatever happened to it before. */
  explicit: boolean;
}

export type FollowStep =
  | { type: "none" }
  /** Bring this tab to the front of the pane, moving it there first if it is elsewhere. */
  | { type: "show"; tabId: string; paneId: string }
  /** Open the chat's canvas card in the pane: it opens the board, or says why it cannot. */
  | { type: "open"; paneId: string }
  /**
   * No pane shows a canvas: open one beside the chat's pane, with the chat's canvas tab in it, or
   * else a new card. Splitting the chat's pane when it is the only one; otherwise as Paseo's side pane.
   */
  | { type: "beside"; paneId: string; tabId: string | null; split: boolean }
  /** Close these canvas tabs (Paseo removes a pane when its last tab goes); `restore`: chats whose canvas comes back with them. */
  | { type: "clear"; tabIds: string[]; restore: string[] };

/** What a layout shows, as far as this chat's canvas goes. */
function look(state: PluginWorkspaceLayoutState, input: Pick<FollowInput, "agentId" | "chatTabId" | "cardPanelId" | "boardBrowsers" | "ownBrowser">) {
  const tab = (id: string | null) => (id === null ? undefined : state.tabs.find((candidate) => candidate.id === id));
  const chat = tab(input.chatTabId);
  const main = state.panes.filter((pane) => pane.kind === "main");
  const isCard = (candidate: PluginLayoutTab | undefined) => candidate?.panelId === input.cardPanelId;
  const isBoard = (candidate: PluginLayoutTab | undefined) =>
    candidate?.panelId === BROWSER_PANEL && typeof candidate.params.browserId === "string" && input.boardBrowsers.has(candidate.params.browserId);
  const isCanvas = (candidate: PluginLayoutTab | undefined) => isCard(candidate) || isBoard(candidate);
  // A chat shown over the workspace (on a phone) or in the Explorer has no side to put a pane on.
  const chatPane = chat?.paneId ? main.find((pane) => pane.id === chat.paneId) : undefined;
  const canvasPanes = chatPane ? main.filter((pane) => pane !== chatPane && isCanvas(tab(pane.activeTabId))) : [];
  const isOwnCard = (candidate: PluginLayoutTab | undefined) => isCard(candidate) && candidate!.params.agentId === input.agentId;
  const ownBoard = input.ownBrowser === null ? undefined : state.tabs.find((candidate) => candidate.panelId === BROWSER_PANEL && candidate.params.browserId === input.ownBrowser);
  // The chat's canvas tab: its board, or else its card (one per chat), which opens the board.
  const own = ownBoard ?? state.tabs.find(isOwnCard);
  const isOwn = (candidate: PluginLayoutTab | undefined) => candidate !== undefined && ((ownBoard !== undefined && candidate.id === ownBoard.id) || isOwnCard(candidate));
  const onShow = canvasPanes.map((pane) => tab(pane.activeTabId)).find(isOwn);
  return { tab, chat, chatPane, main, isCard, isCanvas, canvasPanes, own, onShow };
}

/** The tab showing this chat's canvas beside it (its board, or its card), if one is on show. */
export function canvasOnShow(state: PluginWorkspaceLayoutState, input: Pick<FollowInput, "agentId" | "chatTabId" | "cardPanelId" | "boardBrowsers" | "ownBrowser">): string | null {
  return look(state, input).onShow?.id ?? null;
}

export function planFollow(state: PluginWorkspaceLayoutState, input: FollowInput): FollowStep {
  const { tab, chat, chatPane, main, isCard, isCanvas, canvasPanes, own, onShow } = look(state, input);
  if (!chat || !chatPane) return { type: "none" };
  const ownerOf = (candidate: PluginLayoutTab | undefined): string | undefined =>
    candidate === undefined ? undefined : isCard(candidate) ? (candidate.params.agentId as string | undefined) : input.boardOwners.get(candidate.params.browserId as string);
  const onScreen = new Set(main.map((pane) => tab(pane.activeTabId)).filter((candidate) => candidate?.panelId === CHAT_PANEL).map((candidate) => candidate!.params.agentId));
  // The canvas of another chat still on screen is that chat's: it stays when this chat has none.
  const othersOnScreen = (id: string) => {
    const owner = ownerOf(tab(id));
    return owner !== undefined && owner !== input.agentId && onScreen.has(owner);
  };
  const free = canvasPanes.filter((pane) => !othersOnScreen(pane.activeTabId!));
  const clear = (): FollowStep => {
    const tabIds = free.flatMap((pane: PluginPane) => pane.tabIds.filter((id) => isCanvas(tab(id)) && !othersOnScreen(id)));
    const restore = [...new Set(tabIds.map((id) => ownerOf(tab(id))).filter((owner): owner is string => owner !== undefined && owner !== input.agentId))];
    return tabIds.length > 0 ? { type: "clear", tabIds, restore } : { type: "none" };
  };
  const beside = (tabId: string | null): FollowStep => ({ type: "beside", paneId: chatPane.id, tabId, split: main.length === 1 });

  if (input.off && !input.explicit) return clear();
  if (onShow) return { type: "none" };
  // A pane already showing a canvas, one no other chat on screen shows first: canvases share it.
  const pane = free[0] ?? canvasPanes[0];
  if (own) {
    // Kept in the chat's own pane by hand: it stays there, and nothing else shows beside the chat,
    // unless the pill asks for it.
    if (own.paneId === chatPane.id && !input.explicit) return clear();
    if (pane) return { type: "show", tabId: own.id, paneId: pane.id };
    return beside(own.id);
  }
  if (input.bringBack || input.explicit) return pane ? { type: "open", paneId: pane.id } : beside(null);
  // Closed by the user: the chat gets the whole width.
  return clear();
}

/**
 * Carries out a step, then gives the focus to `focusAfter` (the chat, when the canvas followed it).
 * Layout commands that fail change nothing.
 */
export function runFollow(
  layout: PluginWorkspaceLayout,
  step: FollowStep,
  openCard: (placement: PluginTabPlacement) => PluginTabLocation,
  focusAfter: string | null,
): void {
  if (step.type === "none") return;
  try {
    switch (step.type) {
      case "show":
        if (layout.get().tabs.find((candidate) => candidate.id === step.tabId)?.paneId !== step.paneId) {
          layout.move(step.tabId, { type: "pane", paneId: step.paneId });
        }
        layout.focus(step.tabId);
        break;
      case "open": {
        // An open tab stays where it is: bring it to the pane that shows the canvas.
        const opened = openCard({ type: "pane", paneId: step.paneId });
        if (opened.paneId !== step.paneId) layout.move(opened.tabId, { type: "pane", paneId: step.paneId });
        break;
      }
      case "beside": {
        // A split of the chat's pane gives its space back exactly when it goes only when the chat's
        // pane is the only one; beside other panes, Paseo's side pane, a column of its own, does.
        // No size: Paseo keeps a size it was asked for after the split is gone, and the pane comes and
        // goes with every chat switch. Even halves, as when the user splits a pane.
        const split: PluginTabPlacement = { type: "split", paneId: step.paneId, side: "right" };
        const placement: PluginTabPlacement = step.split ? split : { type: "beside" };
        let placed = step.tabId ? layout.move(step.tabId, placement) : openCard(placement);
        // The chat may itself be in Paseo's side pane: then the canvas goes beside it after all.
        if (placed.paneId === step.paneId) placed = layout.move(placed.tabId, split);
        layout.focus(placed.tabId);
        break;
      }
      case "clear":
        markRestore(step.restore);
        for (const tabId of step.tabIds) layout.close(tabId);
        break;
    }
  } catch {
    // The workspace changed under us; the focus still goes back below.
  }
  if (focusAfter === null) return;
  try {
    layout.focus(focusAfter);
  } catch {
    // The workspace is gone from this client.
  }
}

/**
 * Plans what the pane beside the chat shows, from what this app remembers, and carries it out.
 * `putAway`: the user just closed or moved the chat's canvas (see putAway), so it is not brought back.
 */
export function followChat(
  layout: PluginWorkspaceLayout,
  input: { agentId: string; chatTabId: string; boardUrl: string | null; off: boolean; focusAfter: string | null; explicit?: boolean; putAway?: boolean },
): FollowStep {
  const { agentId, chatTabId, boardUrl, off, focusAfter, explicit = false, putAway = false } = input;
  // Even if another window put it away earlier and would bring it back.
  if (putAway) markSeen(agentId);
  const step = planFollow(layout.get(), {
    agentId,
    chatTabId,
    cardPanelId: CARD_PANEL,
    boardBrowsers: knownBrowsers(),
    boardOwners: boardOwners(),
    ownBrowser: boardUrl ? rememberedBrowser(agentId, boardUrl) : null,
    bringBack: bringsBack(agentId),
    off,
    explicit,
  });
  // On show: closing it again is the user's call, or the plugin's when the chat is left.
  if (step.type === "open" || step.type === "beside" || step.type === "show") markSeen(agentId);
  runFollow(layout, step, (placement) => layout.open({ panelId: PANEL_ID, params: { agentId } }, { placement }), focusAfter);
  // Turned off: when it is on again, it shows as a canvas never shown here.
  if (off && !explicit) forgetChat(agentId);
  return step;
}

/** Gives the new tab in focus, if one is, the whole width, as a chat whose canvas is off gets it. */
function followNewTab(layout: PluginWorkspaceLayout, before: PluginWorkspaceLayoutState, now: PluginWorkspaceLayoutState): void {
  const newTab = now.tabs.find((tab) => tab.id === now.focusedTabId);
  if (newTab?.panelId !== NEW_TAB_PANEL && newTab?.panelId !== DRAFT_PANEL) return;
  // The page opens where the focus was: opened over a canvas, it goes to that canvas's chat instead.
  if (newTab.panelId === NEW_TAB_PANEL && !before.tabs.some((tab) => tab.id === newTab.id)) {
    const covered = now.tabs.find((tab) => tab.id === before.focusedTabId && tab.paneId === newTab.paneId);
    const paneId = covered ? chatPaneOf(now, covered) : null;
    try {
      if (paneId) layout.move(newTab.id, { type: "pane", paneId });
    } catch {
      // It stays where Paseo put it.
    }
  }
  followChat(layout, { agentId: newTab.id, chatTabId: newTab.id, boardUrl: null, off: true, focusAfter: newTab.id });
}

/** The pane of the chat this canvas tab belongs to, if it is another pane. */
function chatPaneOf(state: PluginWorkspaceLayoutState, canvas: PluginLayoutTab): string | null {
  const agentId = canvas.panelId === CARD_PANEL ? canvas.params.agentId : boardOwners().get(String(canvas.params.browserId));
  const chatTabId = agentId ? chatTabOf(state, String(agentId)) : null;
  const paneId = state.tabs.find((tab) => tab.id === chatTabId)?.paneId ?? null;
  return paneId === canvas.paneId ? null : paneId;
}

/** Ends each workspace's watch for new tabs. */
const watches = new WeakMap<PluginWorkspaceLayout, () => void>();

/**
 * While a canvas is open in this workspace, a new tab that takes focus gets the whole width. It has
 * no pill to see to that, and Paseo freezes a chat's pill once another tab covers the chat, so the
 * watch goes on without them. Paseo ends it when it stops the plugin.
 */
export function watchNewTabs(layout: PluginWorkspaceLayout): void {
  let now = layout.get();
  if (watches.has(layout) || !hasCanvas(now)) return;
  const follow = () => {
    const before = now;
    now = layout.get();
    followNewTab(layout, before, now);
    if (!hasCanvas(layout.get())) unwatchNewTabs(layout);
  };
  // Paseo may still be placing the tab when it tells listeners: that is done first.
  watches.set(layout, layout.subscribe(() => void Promise.resolve().then(follow)));
}

/** Where panes are not side by side, a new tab leaves the canvas alone. */
export function unwatchNewTabs(layout: PluginWorkspaceLayout): void {
  watches.get(layout)?.();
  watches.delete(layout);
}

function hasCanvas({ tabs }: PluginWorkspaceLayoutState): boolean {
  const boards = knownBrowsers();
  return tabs.some((tab) => tab.panelId === CARD_PANEL || (tab.panelId === BROWSER_PANEL && boards.has(String(tab.params.browserId))));
}

/** The chat's tab in a main pane: the focused one when the chat is open more than once. */
function chatTabOf(state: PluginWorkspaceLayoutState, agentId: string): string | null {
  const chats = state.tabs.filter(
    (tab) => tab.panelId === CHAT_PANEL && tab.params.agentId === agentId && state.panes.some((pane) => pane.id === tab.paneId && pane.kind === "main"),
  );
  return (chats.find((tab) => tab.id === state.focusedTabId) ?? chats[0])?.id ?? null;
}

/**
 * A tap on the pill, or the command, once the canvas is on: shows the chat's canvas beside it with
 * the focus on it, bringing it back if it was put away. False when nothing could be put on show
 * here: the chat is in no main pane (on a phone it is shown over the workspace), or Paseo refused.
 */
export function showCanvas(layout: PluginWorkspaceLayout, agentId: string, boardUrl: string | null): boolean {
  const chatTabId = chatTabOf(layout.get(), agentId);
  if (!chatTabId) return false;
  followChat(layout, { agentId, chatTabId, boardUrl, off: false, focusAfter: null, explicit: true });
  const shown = canvasOnShow(layout.get(), {
    agentId,
    chatTabId,
    cardPanelId: CARD_PANEL,
    boardBrowsers: knownBrowsers(),
    ownBrowser: boardUrl ? rememberedBrowser(agentId, boardUrl) : null,
  });
  if (!shown) return false;
  if (layout.get().focusedTabId !== shown) layout.focus(shown);
  return true;
}

/** The chats in front of their panes, as one string a hook can compare. */
export function chatsOnScreen(state: PluginWorkspaceLayoutState): string {
  const fronts = state.panes.filter((pane) => pane.kind === "main").map((pane) => state.tabs.find((tab) => tab.id === pane.activeTabId));
  return [...new Set(fronts.filter((tab) => tab?.panelId === CHAT_PANEL).map((tab) => String(tab!.params.agentId)))].sort().join(" ");
}

export interface FollowMark {
  /** The chat's tab while it has the focus. */
  tabId: string;
  off: boolean;
  /** Its canvas is on show beside it. */
  onShow: boolean;
  /** The chats on screen (see chatsOnScreen). */
  screen: string;
}

/** The chat's canvas left the screen while the chat had the focus: the user closed it or moved it. */
export function putAway(last: FollowMark | null, now: FollowMark): boolean {
  return last?.tabId === now.tabId && last.onShow && !now.onShow && !now.off;
}

/**
 * When the pane beside a chat is planned again: when the chat takes focus; when its canvas is
 * turned off; when the user puts its canvas away, so what was behind it goes too; and when the
 * chats on screen change, as a pane may then be free. A canvas turned on elsewhere waits for the
 * chat's next focus.
 */
export function shouldFollow(last: FollowMark | null, now: FollowMark): boolean {
  if (last?.tabId !== now.tabId) return true;
  if (!last.off && now.off) return true;
  if (last.screen !== now.screen) return true;
  return putAway(last, now);
}
