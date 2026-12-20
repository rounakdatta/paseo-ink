import type { PluginLayoutTab, PluginPane, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { describe, expect, it } from "vitest";
import { BROWSER_PANEL, CHAT_PANEL, planFollow, runFollow, type FollowInput } from "../client/follow";

const CARD = "ink/canvas";

function tab(id: string, paneId: string | null, panelId: string, params: Record<string, string> = {}): PluginLayoutTab {
  return { id, paneId, panelId, params, locations: ["workspace"], title: id, modified: false };
}
function pane(id: string, tabIds: string[], activeTabId: string | null, kind: PluginPane["kind"] = "main"): PluginPane {
  return { id, kind, tabIds, activeTabId };
}
function layoutState(panes: PluginPane[], tabs: PluginLayoutTab[], focusedTabId: string | null = null): PluginWorkspaceLayoutState {
  return { panes, tabs, focusedPaneId: null, focusedTabId, explorer: { visible: false } };
}

// Chats A and B in the main pane; the side pane shows A's board. B's board tab sits behind it.
const chatA = tab("t-chat-a", "main", CHAT_PANEL, { agentId: "a" });
const chatB = tab("t-chat-b", "main", CHAT_PANEL, { agentId: "b" });
const boardA = tab("t-board-a", "side", BROWSER_PANEL, { browserId: "br-a" });
const boardB = tab("t-board-b", "side", BROWSER_PANEL, { browserId: "br-b" });
const known = new Set(["br-a", "br-b"]);
const input = (over: Partial<FollowInput> = {}): FollowInput => ({
  agentId: "b",
  chatTabId: chatB.id,
  cardPanelId: CARD,
  boardBrowsers: known,
  ownBrowser: "br-b",
  off: false,
  ...over,
});
const sideShowsA = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id, boardB.id], boardA.id)], [chatA, chatB, boardA, boardB]);

describe("the canvas follows the chat", () => {
  it("brings the chat's own board to the front of the pane showing a canvas", () => {
    expect(planFollow(sideShowsA, input())).toEqual({ type: "show", tabId: boardB.id, paneId: "side" });
  });

  it("moves the chat's board into that pane when it is hidden somewhere else", () => {
    const elsewhere = { ...boardB, paneId: "third" };
    const file = tab("t-file", "third", "paseo/file", { path: "a.ts" });
    const state = layoutState(
      [pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id], boardA.id), pane("third", [elsewhere.id, file.id], file.id)],
      [chatA, chatB, boardA, elsewhere, file],
    );
    expect(planFollow(state, input())).toEqual({ type: "show", tabId: boardB.id, paneId: "side" });
  });

  it("leaves the chat's board where it is when it is already on show in a pane of its own", () => {
    const own = { ...boardB, paneId: "third" };
    const state = layoutState(
      [pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id], boardA.id), pane("third", [own.id], own.id)],
      [chatA, chatB, boardA, own],
    );
    expect(planFollow(state, input())).toEqual({ type: "none" });
  });

  it("does nothing when the chat's board is already in front", () => {
    const state = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id, boardB.id], boardB.id)], [chatA, chatB, boardA, boardB]);
    expect(planFollow(state, input())).toEqual({ type: "none" });
  });

  it("shows the card for a chat whose canvas is off, instead of another chat's board", () => {
    expect(planFollow(sideShowsA, input({ off: true, ownBrowser: null }))).toEqual({ type: "open", paneId: "side" });
  });

  it("leaves the card alone when it already shows this chat", () => {
    const card = tab("t-card", "side", CARD, { agentId: "b" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [boardA.id, card.id], card.id)], [chatB, boardA, card]);
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "none" });
  });

  it("switches the card from another chat to this one", () => {
    const card = tab("t-card", "side", CARD, { agentId: "a" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [card.id], card.id)], [chatB, card]);
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "open", paneId: "side" });
  });

  it("opens the card, which opens the board, when the chat's board tab is not open", () => {
    expect(planFollow(sideShowsA, input({ ownBrowser: null }))).toEqual({ type: "open", paneId: "side" });
    const closed = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [boardA.id], boardA.id)], [chatB, boardA]);
    expect(planFollow(closed, input())).toEqual({ type: "open", paneId: "side" });
  });

  it("leaves a pane showing something else alone, even an agent's own browser", () => {
    const file = tab("t-file", "side", "paseo/file", { path: "a.ts" });
    const agentsBrowser = tab("t-web", "side", BROWSER_PANEL, { browserId: "br-agent" });
    for (const front of [file, agentsBrowser]) {
      const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [boardA.id, front.id], front.id)], [chatB, boardA, front]);
      expect(planFollow(state, input())).toEqual({ type: "none" });
    }
  });

  it("never touches the chat's own pane", () => {
    const state = layoutState([pane("main", [chatB.id, boardA.id, boardB.id], boardA.id)], [chatB, boardA, boardB]);
    expect(planFollow(state, input())).toEqual({ type: "none" });
  });

  it("does nothing on a phone, where a chat is shown over the workspace", () => {
    const sheet = { ...chatB, paneId: null };
    const state = layoutState([pane("side", [boardA.id], boardA.id)], [sheet, boardA]);
    expect(planFollow(state, input())).toEqual({ type: "none" });
  });

  it("ignores the Explorer, which never shows the canvas", () => {
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("explorer", [boardA.id], boardA.id, "explorer")], [chatB, boardA]);
    expect(planFollow(state, input())).toEqual({ type: "none" });
  });
});

describe("following, carried out", () => {
  function fakeLayout(state: PluginWorkspaceLayoutState, fail?: "move") {
    const calls: string[] = [];
    const layout = {
      get: () => state,
      move: (tabId: string, placement: { paneId?: string }) => {
        calls.push(`move ${tabId} ${placement.paneId}`);
        if (fail === "move") throw new Error("gone");
        return { tabId, paneId: placement.paneId ?? null };
      },
      focus: (tabId: string) => void calls.push(`focus ${tabId}`),
    } as unknown as PluginWorkspaceLayout;
    return { layout, calls };
  }
  const noOpen = () => {
    throw new Error("not expected");
  };

  it("brings the board forward and gives the focus back to the chat", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "show", tabId: boardB.id, paneId: "side" }, noOpen, chatB.id);
    expect(calls).toEqual([`focus ${boardB.id}`, `focus ${chatB.id}`]);
  });

  it("moves a board that is elsewhere first", () => {
    const elsewhere = { ...boardB, paneId: "third" };
    const { layout, calls } = fakeLayout(layoutState([], [chatB, elsewhere]));
    runFollow(layout, { type: "show", tabId: boardB.id, paneId: "side" }, noOpen, chatB.id);
    expect(calls).toEqual([`move ${boardB.id} side`, `focus ${boardB.id}`, `focus ${chatB.id}`]);
  });

  it("opens the card in the pane, moves it there if it was elsewhere, and gives the focus back", () => {
    const opened: string[] = [];
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "open", paneId: "side" }, (paneId) => (opened.push(paneId), { tabId: "t-card", paneId: "third" }), chatB.id);
    expect(opened).toEqual(["side"]);
    expect(calls).toEqual(["move t-card side", `focus ${chatB.id}`]);
  });

  it("still gives the focus back when the layout refuses a step", () => {
    const { layout, calls } = fakeLayout(layoutState([], [chatB, { ...boardB, paneId: "third" }]), "move");
    runFollow(layout, { type: "show", tabId: boardB.id, paneId: "side" }, noOpen, chatB.id);
    expect(calls).toEqual([`move ${boardB.id} side`, `focus ${chatB.id}`]);
  });

  it("does nothing at all when there is nothing to do", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "none" }, noOpen, chatB.id);
    expect(calls).toEqual([]);
  });
});
