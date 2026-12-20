import type { PluginLayoutTab, PluginPane, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { describe, expect, it } from "vitest";
import { rememberBrowser, rememberedBrowser } from "../client/browsers";
import { BROWSER_PANEL, CHAT_PANEL } from "../client/follow";
import { handOver } from "../client/hand-over";

function tab(id: string, paneId: string, panelId: string, params: Record<string, string> = {}): PluginLayoutTab {
  return { id, paneId, panelId, params, locations: ["workspace"], title: id, modified: false };
}

/**
 * A layout that behaves as Paseo's does where it matters here: listeners hear of each change at
 * once, and its browser opens a tab in the focused pane, tells the listeners, then brings the tab
 * forward and focuses it.
 */
function paseo(focused: "chat" | "card", extra: PluginLayoutTab[] = []) {
  const chat = tab("t-chat", "main", CHAT_PANEL, { agentId: "x" });
  const card = tab("t-card", "side", "ink/canvas", { agentId: "x" });
  let state: PluginWorkspaceLayoutState = {
    panes: [
      { id: "main", kind: "main", tabIds: [chat.id], activeTabId: chat.id },
      { id: "side", kind: "main", tabIds: [...extra.map((t) => t.id), card.id], activeTabId: card.id },
    ],
    tabs: [chat, ...extra, card],
    focusedPaneId: focused === "chat" ? "main" : "side",
    focusedTabId: focused === "chat" ? chat.id : card.id,
    explorer: { visible: false },
  };
  const listeners = new Set<() => void>();
  const set = (next: PluginWorkspaceLayoutState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const withPane = (paneId: string, change: (pane: PluginPane) => PluginPane) => state.panes.map((pane) => (pane.id === paneId ? change(pane) : pane));
  const focus = (tabId: string) => {
    const target = state.tabs.find((t) => t.id === tabId);
    if (!target?.paneId) return;
    set({ ...state, focusedTabId: tabId, focusedPaneId: target.paneId, panes: withPane(target.paneId, (pane) => ({ ...pane, activeTabId: tabId })) });
  };
  const close = (tabId: string) => {
    const target = state.tabs.find((t) => t.id === tabId);
    if (!target?.paneId) return;
    const panes = withPane(target.paneId, (pane) => {
      const tabIds = pane.tabIds.filter((id) => id !== tabId);
      return { ...pane, tabIds, activeTabId: pane.activeTabId === tabId ? (tabIds.at(-1) ?? null) : pane.activeTabId };
    });
    set({ ...state, tabs: state.tabs.filter((t) => t.id !== tabId), panes, focusedTabId: state.focusedTabId === tabId ? null : state.focusedTabId });
  };
  const layout = {
    get: () => state,
    focus,
    close,
    move: () => {
      throw new Error("not expected");
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  } as unknown as PluginWorkspaceLayout;
  let opened = 0;
  const openBrowser = () => {
    opened += 1;
    const browser = tab(`t-browser-${opened}`, state.focusedPaneId!, BROWSER_PANEL, { browserId: `br-${focused}-${opened}` });
    set({ ...state, tabs: [...state.tabs, browser], panes: withPane(browser.paneId!, (pane) => ({ ...pane, tabIds: [...pane.tabIds, browser.id] })) });
    focus(browser.id);
  };
  return { layout, openBrowser, state: () => state, opened: () => opened, chat, card };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const failNot = (message: string) => {
  throw new Error(`unexpected failure: ${message}`);
};

describe("handing the card over to the board", () => {
  it("gives the focus back to the chat the canvas followed, with the board in front beside it", async () => {
    const world = paseo("chat");
    handOver(world.layout, world.openBrowser, { url: "https://ink/b?claim=1", boardUrl: "https://ink/b1", workspaceId: "w", agentId: "follow", selfTabId: world.card.id, onFail: failNot });
    await settled();
    const state = world.state();
    expect(state.focusedTabId).toBe(world.chat.id);
    expect(state.panes.find((pane) => pane.id === "side")?.activeTabId).toBe("t-browser-1");
    expect(state.tabs.some((t) => t.id === world.card.id)).toBe(false);
    expect(rememberedBrowser("follow", "https://ink/b1")).toBe("br-chat-1");
  });

  it("leaves the focus on the board after a tap on the pill", async () => {
    const world = paseo("card");
    handOver(world.layout, world.openBrowser, { url: "https://ink/b", boardUrl: "https://ink/b2", workspaceId: "w", agentId: "tap", selfTabId: world.card.id, onFail: failNot });
    await settled();
    expect(world.state().focusedTabId).toBe("t-browser-1");
  });

  it("brings back the chat's open board tab instead of opening another, and gives the focus back", async () => {
    const open = tab("t-open", "side", BROWSER_PANEL, { browserId: "br-open" });
    rememberBrowser("again", "br-open", "https://ink/b3");
    const world = paseo("chat", [open]);
    handOver(world.layout, world.openBrowser, { url: "https://ink/b", boardUrl: "https://ink/b3", workspaceId: "w", agentId: "again", selfTabId: world.card.id, onFail: failNot });
    await settled();
    expect(world.opened()).toBe(0);
    expect(world.state().focusedTabId).toBe(world.chat.id);
    expect(world.state().panes.find((pane) => pane.id === "side")?.activeTabId).toBe("t-open");
  });

  it("says so, and gives the focus back, when Paseo's browser refuses", async () => {
    const world = paseo("chat");
    const told: string[] = [];
    const refuse = () => {
      throw new Error("no browser here");
    };
    handOver(world.layout, refuse, { url: "https://ink/b", boardUrl: "https://ink/b4", workspaceId: "w", agentId: "refused", selfTabId: world.card.id, onFail: (m) => told.push(m) });
    await settled();
    expect(told).toEqual(["Paseo's browser could not open the board (no browser here). Open it in Ink instead."]);
    expect(world.state().focusedTabId).toBe(world.chat.id);
  });
});
