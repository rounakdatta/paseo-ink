import type { PluginLayoutTab, PluginPane, PluginTabPlacement, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { describe, expect, it } from "vitest";
import { bringsBack, markSeen } from "../client/browsers";
import { BROWSER_PANEL, CHAT_PANEL, planFollow, putAway, runFollow, shouldFollow, type FollowInput } from "../client/follow";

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
const input = (over: Partial<FollowInput> = {}): FollowInput => ({
  agentId: "b",
  chatTabId: chatB.id,
  cardPanelId: CARD,
  boardBrowsers: new Set(["br-a", "br-b", "br-old"]),
  boardOwners: new Map([
    ["br-a", "a"],
    ["br-b", "b"],
  ]),
  ownBrowser: "br-b",
  bringBack: false,
  off: false,
  explicit: false,
  ...over,
});
const sideShowsA = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id, boardB.id], boardA.id)], [chatA, chatB, boardA, boardB]);
const sideShowsOnlyA = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id], boardA.id)], [chatA, chatB, boardA]);
const alone = layoutState([pane("main", [chatA.id, chatB.id], chatB.id)], [chatA, chatB]);
const beside = (tabId: string | null, over: { split?: boolean } = {}) => ({ type: "beside", paneId: "main", tabId, split: true, ...over });

describe("a chat with its canvas on show gets its own board beside it", () => {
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

  it("does nothing when the chat's board, or its card, is already in front", () => {
    const front = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [boardA.id, boardB.id], boardB.id)], [chatA, chatB, boardA, boardB]);
    expect(planFollow(front, input())).toEqual({ type: "none" });
    const card = tab("t-card", "side", CARD, { agentId: "b" });
    const cardFront = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [boardA.id, card.id], card.id)], [chatB, boardA, card]);
    expect(planFollow(cardFront, input({ ownBrowser: null }))).toEqual({ type: "none" });
  });

  it("brings back a canvas the plugin put away when the chat was left: the card opens the board again", () => {
    expect(planFollow(sideShowsOnlyA, input({ bringBack: true }))).toEqual({ type: "open", paneId: "side" });
    expect(planFollow(alone, input({ bringBack: true }))).toEqual(beside(null));
  });

  it("opens the chat's own card over another chat's, which stays that chat's", () => {
    const card = tab("t-card", "side", CARD, { agentId: "a" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [card.id], card.id)], [chatB, card]);
    expect(planFollow(state, input({ ownBrowser: null, bringBack: true }))).toEqual({ type: "open", paneId: "side" });
  });

  it("shows the chat's own card, one that has not opened the board yet, as its canvas", () => {
    const cardA = tab("t-card-a", "side", CARD, { agentId: "a" });
    const cardB = tab("t-card-b", "side", CARD, { agentId: "b" });
    const state = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("side", [cardB.id, cardA.id], cardA.id)], [chatA, chatB, cardA, cardB]);
    // Shown before, so nothing to bring back: the card is still the chat's canvas.
    expect(planFollow(state, input({ ownBrowser: null }))).toEqual({ type: "show", tabId: cardB.id, paneId: "side" });
  });

  it("splits the chat's pane when it is the only one, and opens Paseo's side pane beside other panes", () => {
    expect(planFollow(alone, input({ bringBack: true }))).toEqual(beside(null, { split: true }));
    const terminal = tab("t-term", "right", "paseo/terminal", { terminalId: "x" });
    const twoPanes = layoutState([pane("main", [chatA.id, chatB.id], chatB.id), pane("right", [terminal.id], terminal.id)], [chatA, chatB, terminal]);
    expect(planFollow(twoPanes, input({ bringBack: true }))).toEqual(beside(null, { split: false }));
  });

  it("leaves a pane showing something else alone, and opens the canvas beside the chat instead", () => {
    const file = tab("t-file", "side", "paseo/file", { path: "a.ts" });
    const agentsBrowser = tab("t-web", "side", BROWSER_PANEL, { browserId: "br-agent" });
    for (const front of [file, agentsBrowser]) {
      const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [boardA.id, front.id], front.id)], [chatB, boardA, front]);
      expect(planFollow(state, input({ ownBrowser: null, bringBack: true }))).toEqual(beside(null, { split: false }));
    }
  });

  it("moves the chat's board out from behind something else into a pane beside the chat", () => {
    const own = { ...boardB, paneId: "third" };
    const file = tab("t-file", "third", "paseo/file", { path: "a.ts" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("third", [own.id, file.id], file.id)], [chatB, own, file]);
    expect(planFollow(state, input())).toEqual(beside(own.id, { split: false }));
  });

  it("leaves a board kept in the chat's own pane there, unless the pill asks for it", () => {
    const state = layoutState([pane("main", [chatB.id, boardA.id, boardB.id], chatB.id)], [chatB, { ...boardA, paneId: "main" }, { ...boardB, paneId: "main" }]);
    expect(planFollow(state, input())).toEqual({ type: "none" });
    expect(planFollow(state, input({ off: true }))).toEqual({ type: "none" });
    expect(planFollow(state, input({ explicit: true }))).toEqual(beside(boardB.id));
  });

  it("keeps a board kept in the chat's own pane there even with a pane free beside, which goes", () => {
    const kept = { ...boardB, paneId: "main" };
    const state = layoutState([pane("main", [chatB.id, kept.id], chatB.id), pane("side", [boardA.id], boardA.id)], [chatB, kept, boardA]);
    expect(planFollow(state, input())).toEqual({ type: "clear", tabIds: [boardA.id], restore: ["a"] });
    expect(planFollow(state, input({ explicit: true }))).toEqual({ type: "show", tabId: kept.id, paneId: "side" });
  });

  it("shares the pane beside chats side by side: it shows the canvas of the chat in focus", () => {
    // A and B side by side; A's board beside them, B's behind it.
    const left = { ...chatA, paneId: "left" };
    const right = { ...chatB, paneId: "right" };
    const state = layoutState([pane("left", [left.id], left.id), pane("right", [right.id], right.id), pane("side", [boardA.id, boardB.id], boardA.id)], [left, right, boardA, boardB]);
    // B's canvas off: A's board stays.
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "none" });
    // B's canvas on: B's board comes forward in that pane; A's stays behind it, and no pane is added.
    expect(planFollow(state, input())).toEqual({ type: "show", tabId: boardB.id, paneId: "side" });
    expect(planFollow(state, input({ ownBrowser: null, bringBack: true }))).toEqual({ type: "open", paneId: "side" });
  });

  it("closes only the canvases of chats no longer on screen", () => {
    // C, whose canvas is off, in front on the left; B on the right; A's board in front beside them, B's behind it.
    const chatC = tab("t-chat-c", "left", CHAT_PANEL, { agentId: "c" });
    const left = { ...chatA, paneId: "left" };
    const right = { ...chatB, paneId: "right" };
    const state = layoutState([pane("left", [left.id, chatC.id], chatC.id), pane("right", [right.id], right.id), pane("side", [boardA.id, boardB.id], boardA.id)], [left, chatC, right, boardA, boardB]);
    expect(planFollow(state, input({ agentId: "c", chatTabId: chatC.id, off: true, ownBrowser: null }))).toEqual({ type: "clear", tabIds: [boardA.id], restore: ["a"] });
  });

  it("does nothing for a chat on a phone, shown over the workspace, or in the Explorer", () => {
    const sheet = { ...chatB, paneId: null };
    expect(planFollow(layoutState([pane("side", [boardA.id], boardA.id)], [sheet, boardA]), input({ bringBack: true }))).toEqual({ type: "none" });
    const inExplorer = { ...chatB, paneId: "explorer" };
    const state = layoutState([pane("main", [chatA.id], chatA.id), pane("explorer", [inExplorer.id], inExplorer.id, "explorer"), pane("side", [boardA.id], boardA.id)], [chatA, inExplorer, boardA]);
    expect(planFollow(state, input({ bringBack: true, off: true }))).toEqual({ type: "none" });
  });

  it("ignores the Explorer, which never shows the canvas", () => {
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("explorer", [boardA.id], boardA.id, "explorer")], [chatB, boardA]);
    expect(planFollow(state, input({ off: true }))).toEqual({ type: "none" });
  });
});

describe("a chat without a canvas on show gets the whole width", () => {
  it("closes the canvas tabs beside a chat whose canvas is off, to come back with their chats", () => {
    expect(planFollow(sideShowsA, input({ off: true, ownBrowser: null }))).toEqual({ type: "clear", tabIds: [boardA.id, boardB.id], restore: ["a"] });
  });

  it("closes a card too, and a board a chat no longer uses", () => {
    const card = tab("t-card", "side", CARD, { agentId: "a" });
    const old = tab("t-old", "side", BROWSER_PANEL, { browserId: "br-old" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [old.id, card.id], card.id)], [chatB, old, card]);
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "clear", tabIds: [old.id, card.id], restore: ["a"] });
  });

  it("keeps the user's own tabs in that pane, so the pane stays for them", () => {
    const terminal = tab("t-term", "side", "paseo/terminal", { terminalId: "x" });
    const agentsBrowser = tab("t-web", "side", BROWSER_PANEL, { browserId: "br-agent" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [terminal.id, agentsBrowser.id, boardA.id], boardA.id)], [chatB, terminal, agentsBrowser, boardA]);
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "clear", tabIds: [boardA.id], restore: ["a"] });
  });

  it("leaves a pane showing something else alone, and the chat's own pane", () => {
    const file = tab("t-file", "side", "paseo/file", { path: "a.ts" });
    const hidden = layoutState([pane("main", [chatB.id, boardB.id], chatB.id), pane("side", [boardA.id, file.id], file.id)], [chatB, { ...boardB, paneId: "main" }, boardA, file]);
    expect(planFollow(hidden, input({ off: true, ownBrowser: null }))).toEqual({ type: "none" });
  });

  it("does nothing when no pane shows a canvas", () => {
    expect(planFollow(alone, input({ off: true, ownBrowser: null }))).toEqual({ type: "none" });
  });

  it("keeps a canvas the user closed closed", () => {
    // B's board was opened (br-b) and is gone, and the plugin did not put it away.
    expect(planFollow(sideShowsOnlyA, input())).toEqual({ type: "clear", tabIds: [boardA.id], restore: ["a"] });
    expect(planFollow(alone, input())).toEqual({ type: "none" });
    expect(planFollow(alone, input({ ownBrowser: null }))).toEqual({ type: "none" });
  });

  it("never brings back the canvas of the chat it is clearing for", () => {
    const card = tab("t-card", "side", CARD, { agentId: "b" });
    const state = layoutState([pane("main", [chatB.id], chatB.id), pane("side", [card.id], card.id)], [chatB, card]);
    expect(planFollow(state, input({ off: true, ownBrowser: null }))).toEqual({ type: "clear", tabIds: [card.id], restore: [] });
  });
});

describe("a tap on the pill shows the canvas, whatever happened to it", () => {
  it("opens the card beside the chat for a canvas the user closed", () => {
    expect(planFollow(alone, input({ explicit: true }))).toEqual(beside(null));
    expect(planFollow(sideShowsOnlyA, input({ explicit: true }))).toEqual({ type: "open", paneId: "side" });
  });

  it("shows the canvas even when the daemon still said off a moment ago", () => {
    expect(planFollow(alone, input({ explicit: true, off: true, ownBrowser: null }))).toEqual(beside(null));
  });
});

describe("when the pane is planned again", () => {
  const mark = (over: Partial<{ tabId: string; off: boolean; onShow: boolean; screen: string }> = {}) => ({ tabId: "t", off: false, onShow: true, screen: "a", ...over });

  it("plans when the chat takes focus", () => {
    expect(shouldFollow(null, mark())).toBe(true);
    expect(shouldFollow(mark({ tabId: "other" }), mark())).toBe(true);
  });

  it("plans when the chat's canvas is turned off, and not when it is turned on", () => {
    expect(shouldFollow(mark(), mark({ off: true }))).toBe(true);
    expect(shouldFollow(mark({ off: true, onShow: false }), mark({ onShow: false }))).toBe(false);
  });

  it("plans when the chats on screen change", () => {
    expect(shouldFollow(mark({ screen: "a b" }), mark())).toBe(true);
  });

  it("plans when the chat's canvas leaves the screen, not when it comes on", () => {
    expect(shouldFollow(mark(), mark({ onShow: false }))).toBe(true);
    expect(shouldFollow(mark({ onShow: false }), mark())).toBe(false);
    expect(shouldFollow(mark(), mark())).toBe(false);
  });

  it("takes a canvas that left the screen while its chat had the focus as put away by the user", () => {
    expect(putAway(mark(), mark({ onShow: false }))).toBe(true);
    // Not when the chat just took the focus, nor when the canvas was turned off.
    expect(putAway(mark({ tabId: "other" }), mark({ onShow: false }))).toBe(false);
    expect(putAway(null, mark({ onShow: false }))).toBe(false);
    expect(putAway(mark(), mark({ onShow: false, off: true }))).toBe(false);
  });
});

describe("following, carried out", () => {
  const where = (placement: PluginTabPlacement) =>
    placement.type === "split" ? `split ${placement.paneId} ${placement.side}${placement.size === undefined ? "" : ` ${placement.size}`}` : placement.type === "pane" ? placement.paneId : placement.type;
  function fakeLayout(state: PluginWorkspaceLayoutState, options: { fail?: "move"; besideLands?: string } = {}) {
    const calls: string[] = [];
    const land = (placement: PluginTabPlacement) => (placement.type === "pane" ? placement.paneId : placement.type === "beside" ? (options.besideLands ?? "side") : "new");
    const layout = {
      get: () => state,
      move: (tabId: string, placement: PluginTabPlacement) => {
        calls.push(`move ${tabId} ${where(placement)}`);
        if (options.fail === "move") throw new Error("gone");
        return { tabId, paneId: land(placement) };
      },
      focus: (tabId: string) => void calls.push(`focus ${tabId}`),
      close: (tabId: string) => void calls.push(`close ${tabId}`),
    } as unknown as PluginWorkspaceLayout;
    return { layout, calls, land };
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
    runFollow(layout, { type: "open", paneId: "side" }, (placement) => (opened.push(where(placement)), { tabId: "t-card", paneId: "third" }), chatB.id);
    expect(opened).toEqual(["side"]);
    expect(calls).toEqual(["move t-card side", `focus ${chatB.id}`]);
  });

  it("opens the card in a split of the chat's pane, or in Paseo's side pane", () => {
    for (const split of [true, false]) {
      const opened: string[] = [];
      const { layout, calls, land } = fakeLayout(alone);
      runFollow(layout, { type: "beside", paneId: "main", tabId: null, split }, (placement) => (opened.push(where(placement)), { tabId: "t-card", paneId: land(placement) }), chatB.id);
      expect(opened).toEqual([split ? "split main right" : "beside"]);
      expect(calls).toEqual(["focus t-card", `focus ${chatB.id}`]);
    }
  });

  it("moves the chat's open card to the new pane", () => {
    const { layout, calls } = fakeLayout(alone);
    runFollow(layout, { type: "beside", paneId: "main", tabId: "t-card", split: true }, noOpen, chatB.id);
    expect(calls).toEqual(["move t-card split main right", "focus t-card", `focus ${chatB.id}`]);
  });

  it("moves the chat's board to the new pane", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "beside", paneId: "main", tabId: boardB.id, split: false }, noOpen, chatB.id);
    expect(calls).toEqual([`move ${boardB.id} beside`, `focus ${boardB.id}`, `focus ${chatB.id}`]);
  });

  it("splits the chat's pane after all when the chat is itself in Paseo's side pane", () => {
    const { layout, calls } = fakeLayout(sideShowsA, { besideLands: "main" });
    runFollow(layout, { type: "beside", paneId: "main", tabId: boardB.id, split: false }, noOpen, chatB.id);
    expect(calls).toEqual([`move ${boardB.id} beside`, `move ${boardB.id} split main right`, `focus ${boardB.id}`, `focus ${chatB.id}`]);
  });

  it("closes the canvas tabs, remembers whose canvases come back, and gives the focus back", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    markSeen("carried-a");
    markSeen("carried-b");
    runFollow(layout, { type: "clear", tabIds: [boardA.id, boardB.id], restore: ["carried-a"] }, noOpen, chatB.id);
    expect(calls).toEqual([`close ${boardA.id}`, `close ${boardB.id}`, `focus ${chatB.id}`]);
    expect(bringsBack("carried-a")).toBe(true);
    expect(bringsBack("carried-b")).toBe(false);
  });

  it("leaves the focus where the step put it when asked to", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "show", tabId: boardB.id, paneId: "side" }, noOpen, null);
    expect(calls).toEqual([`focus ${boardB.id}`]);
  });

  it("still gives the focus back when the layout refuses a step", () => {
    const { layout, calls } = fakeLayout(layoutState([], [chatB, { ...boardB, paneId: "third" }]), { fail: "move" });
    runFollow(layout, { type: "show", tabId: boardB.id, paneId: "side" }, noOpen, chatB.id);
    expect(calls).toEqual([`move ${boardB.id} side`, `focus ${chatB.id}`]);
  });

  it("does nothing at all when there is nothing to do", () => {
    const { layout, calls } = fakeLayout(sideShowsA);
    runFollow(layout, { type: "none" }, noOpen, chatB.id);
    expect(calls).toEqual([]);
  });
});
