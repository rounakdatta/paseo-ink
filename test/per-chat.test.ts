// The canvas pane as the user meets it: chats switched in a workspace that behaves as Paseo's does,
// with the pill's hook deciding when to plan (as useFollowChat does) and the card handing over to
// Paseo's browser as the real one does.

import type { PluginLayoutTab, PluginPanelTarget, PluginTabLocation, PluginTabPlacement, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { describe, expect, it } from "vitest";
import { knownBrowsers, markRestore, rememberedBrowser } from "../client/browsers";
import { BROWSER_PANEL, CARD_PANEL, CHAT_PANEL, canvasOnShow, chatsOnScreen, followChat, putAway, shouldFollow, showCanvas, type FollowMark } from "../client/follow";
import { handOver } from "../client/hand-over";

interface Pane {
  id: string;
  tabIds: string[];
  activeTabId: string | null;
}

/**
 * Paseo's layout where the plugin meets it: a tab moved or opened takes the focus; a panel opened
 * again for the same chat is shown where it is; a pane goes when its last tab goes (the first pane
 * stays); closing a tab finishes a moment later; Paseo's side pane is a column at the right end,
 * reused while it lasts, whatever is in it; listeners hear of each change at once; the browser opens
 * its tab in the focused pane, then brings it forward.
 */
class Workspace {
  panes: Pane[] = [{ id: "main", tabIds: [], activeTabId: null }];
  tabs = new Map<string, PluginLayoutTab>();
  focusedTabId: string | null = null;
  sidePaneId: string | null = null;
  browsersOpened = 0;
  private next = 0;
  private readonly listeners = new Set<() => void>();

  readonly layout = {
    get: () => this.state(),
    subscribe: (listener: () => void) => {
      this.listeners.add(listener);
      return () => void this.listeners.delete(listener);
    },
    focus: (tabId: string) => this.focus(tabId),
    close: (tabId: string) => void Promise.resolve().then(() => this.remove(tabId)),
    move: (tabId: string, placement: PluginTabPlacement) => this.place(tabId, placement),
    open: (target: PluginPanelTarget, options: { placement?: PluginTabPlacement } = {}): PluginTabLocation => {
      const panelId = target.panelId.includes("/") ? target.panelId : `ink/${target.panelId}`;
      // An agent panel with no identity: one tab per chat.
      const agentId = (target.params as Record<string, string> | undefined)?.agentId;
      const existing = [...this.tabs.values()].find((tab) => tab.panelId === panelId && tab.params.agentId === agentId);
      if (existing) {
        this.focus(existing.id);
        return { tabId: existing.id, paneId: existing.paneId };
      }
      const tab = this.add(panelId, (target.params ?? {}) as Record<string, string>, this.focusedPane());
      return this.place(tab.id, options.placement ?? { type: "focused" });
    },
  } as unknown as PluginWorkspaceLayout;

  state(): PluginWorkspaceLayoutState {
    const focused = this.focusedTabId ? this.tabs.get(this.focusedTabId) : undefined;
    return {
      panes: this.panes.map((pane) => ({ id: pane.id, kind: "main" as const, tabIds: [...pane.tabIds], activeTabId: pane.activeTabId })),
      tabs: [...this.tabs.values()],
      focusedPaneId: focused?.paneId ?? null,
      focusedTabId: this.focusedTabId,
      explorer: { visible: false },
    };
  }

  /** Opens a tab, as the user does. */
  add(panelId: string, params: Record<string, string>, paneId = "main"): PluginLayoutTab {
    this.next += 1;
    const tab = { id: `t-${this.next}`, paneId, panelId, params, locations: ["workspace"], title: panelId, modified: false } as PluginLayoutTab;
    this.tabs.set(tab.id, tab);
    const pane = this.panes.find((candidate) => candidate.id === paneId)!;
    pane.tabIds.push(tab.id);
    pane.activeTabId ??= tab.id;
    this.changed();
    return tab;
  }

  /** A pane of the user's, at the right end. */
  addPane(id: string): void {
    this.panes.push({ id, tabIds: [], activeTabId: null });
  }

  boards(): PluginLayoutTab[] {
    return [...this.tabs.values()].filter((tab) => tab.panelId === BROWSER_PANEL);
  }

  front(paneId: string | undefined): PluginLayoutTab | undefined {
    const pane = this.panes.find((candidate) => candidate.id === paneId);
    return pane?.activeTabId ? this.tabs.get(pane.activeTabId) : undefined;
  }

  readonly openBrowser = (input: { url: string }) => {
    this.browsersOpened += 1;
    const tab = this.add(BROWSER_PANEL, { browserId: `br-${this.browsersOpened}-${this.next}`, url: input.url }, this.focusedPane());
    this.focus(tab.id);
  };

  focus(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab?.paneId) return;
    this.panes.find((pane) => pane.id === tab.paneId)!.activeTabId = tabId;
    this.focusedTabId = tabId;
    this.changed();
  }

  private focusedPane(): string {
    const focused = this.focusedTabId ? this.tabs.get(this.focusedTabId) : undefined;
    return focused?.paneId ?? this.panes[0]!.id;
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private detach(tabId: string): void {
    const tab = this.tabs.get(tabId)!;
    const pane = this.panes.find((candidate) => candidate.id === tab.paneId)!;
    pane.tabIds = pane.tabIds.filter((id) => id !== tabId);
    if (pane.activeTabId === tabId) pane.activeTabId = pane.tabIds.at(-1) ?? null;
    if (pane.tabIds.length === 0 && pane !== this.panes[0]) {
      this.panes = this.panes.filter((candidate) => candidate !== pane);
      if (this.sidePaneId === pane.id) this.sidePaneId = null;
    }
    if (this.focusedTabId === tabId) this.focusedTabId = this.panes[0]!.activeTabId;
  }

  private remove(tabId: string): void {
    if (!this.tabs.has(tabId)) return;
    this.detach(tabId);
    this.tabs.delete(tabId);
    this.changed();
  }

  private place(tabId: string, placement: PluginTabPlacement): PluginTabLocation {
    const tab = this.tabs.get(tabId)!;
    let paneId = tab.paneId!;
    if (placement.type === "pane") paneId = placement.paneId;
    else if (placement.type === "split") {
      paneId = `split-${++this.next}`;
      this.panes.splice(this.panes.findIndex((pane) => pane.id === placement.paneId) + 1, 0, { id: paneId, tabIds: [], activeTabId: null });
    } else if (placement.type === "beside") {
      if (!this.panes.some((pane) => pane.id === this.sidePaneId)) {
        this.sidePaneId = `side-${++this.next}`;
        this.panes.push({ id: this.sidePaneId, tabIds: [], activeTabId: null });
      }
      paneId = this.sidePaneId!;
    }
    if (tab.paneId !== paneId) {
      this.detach(tabId);
      this.panes.find((candidate) => candidate.id === paneId)!.tabIds.push(tabId);
      this.tabs.set(tabId, { ...tab, paneId });
    }
    this.focus(tabId);
    return { tabId, paneId };
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Canvas {
  phase: "off" | "ready";
  boardUrl: string | null;
}

/**
 * The plugin in the app. After each thing the user does, every chat's pill decides with the hook's
 * own rule whether to plan its pane, and a card in front of a pane hands over to the browser (on
 * desktop) once per chat and board.
 */
function app(world: Workspace, canvases: Map<string, Canvas>, options: { desktop: boolean }) {
  const marks = new Map<string, FollowMark | null>();
  const handed = new Map<string, string>();
  const react = () => {
    for (const [agentId, canvas] of canvases) {
      const focused = world.focusedTabId ? world.tabs.get(world.focusedTabId) : undefined;
      const chatTabId = focused?.panelId === CHAT_PANEL && focused.params.agentId === agentId ? focused.id : null;
      const ownBrowser = canvas.boardUrl ? rememberedBrowser(agentId, canvas.boardUrl) : null;
      const onShow = chatTabId ? canvasOnShow(world.state(), { agentId, chatTabId, cardPanelId: CARD_PANEL, boardBrowsers: knownBrowsers(), ownBrowser }) !== null : false;
      const last = marks.get(agentId) ?? null;
      const now = chatTabId ? { tabId: chatTabId, off: canvas.phase === "off", onShow, screen: chatsOnScreen(world.state()) } : null;
      marks.set(agentId, now);
      if (now && shouldFollow(last, now)) followChat(world.layout, { agentId, chatTabId: now.tabId, boardUrl: canvas.boardUrl, off: now.off, focusAfter: now.tabId, putAway: putAway(last, now) });
    }
  };
  const drive = async () => {
    for (let round = 0; round < 8; round += 1) {
      await settle();
      react();
      if (!options.desktop) continue;
      for (const pane of world.panes) {
        const card = world.front(pane.id);
        if (card?.panelId !== CARD_PANEL) continue;
        const agentId = card.params.agentId as string;
        const canvas = canvases.get(agentId)!;
        if (!canvas.boardUrl || handed.get(card.id) === `${agentId} ${canvas.boardUrl}`) continue;
        handed.set(card.id, `${agentId} ${canvas.boardUrl}`);
        handOver(world.layout, world.openBrowser, {
          url: canvas.boardUrl,
          boardUrl: canvas.boardUrl,
          workspaceId: "w",
          agentId,
          selfTabId: card.id,
          onFail: (message) => {
            throw new Error(message);
          },
        });
      }
    }
  };
  return {
    /** The user clicks a tab. */
    async click(tabId: string) {
      world.focus(tabId);
      await drive();
    },
    /** The user closes a tab, with its close button. */
    async close(tabId: string) {
      world.layout.close(tabId);
      await drive();
    },
    /** The chat's canvas is turned off. */
    async turnOff(agentId: string) {
      canvases.set(agentId, { ...canvases.get(agentId)!, phase: "off" });
      await drive();
    },
    /** The chat gets a new board (Ink no longer had the old one). */
    async newBoard(agentId: string, boardUrl: string) {
      canvases.set(agentId, { phase: "ready", boardUrl });
      await drive();
    },
    /** A tap on the chat's Canvas pill. */
    async tapPill(agentId: string) {
      showCanvas(world.layout, agentId, canvases.get(agentId)!.boardUrl);
      await drive();
    },
  };
}

let workspaces = 0;
/** A workspace with these chats as tabs of its first pane, each with its own names, so tests do not share boards. */
function setUp(chats: Record<string, Canvas>, options: { desktop: boolean } = { desktop: true }) {
  const prefix = `w${++workspaces}`;
  const world = new Workspace();
  const canvases = new Map<string, Canvas>();
  const tabs: Record<string, string> = {};
  const agents: Record<string, string> = {};
  for (const [name, canvas] of Object.entries(chats)) {
    const agentId = `${prefix}-${name}`;
    agents[name] = agentId;
    canvases.set(agentId, canvas.boardUrl ? { ...canvas, boardUrl: `${canvas.boardUrl}/${prefix}` } : canvas);
    tabs[name] = world.add(CHAT_PANEL, { agentId }).id;
  }
  const plugin = app(world, canvases, options);
  return {
    world,
    plugin,
    tabs,
    agents,
    /** The tab showing the chat's current board, if one is open. */
    boardOf: (name: string) => {
      const canvas = canvases.get(agents[name]!)!;
      const browserId = canvas.boardUrl ? rememberedBrowser(agents[name]!, canvas.boardUrl) : null;
      return world.boards().find((tab) => tab.params.browserId === browserId);
    },
    /** The pane showing a canvas beside the chats, if any. */
    canvasPane: () => world.panes.find((pane) => pane.id !== "main" && [BROWSER_PANEL, CARD_PANEL].includes(world.front(pane.id)?.panelId ?? "")),
  };
}

const ready = (boardUrl: string): Canvas => ({ phase: "ready", boardUrl });
const OFF: Canvas = { phase: "off", boardUrl: null };

describe("each chat's canvas, beside it", () => {
  it("gives a chat without a canvas the whole width, and brings the board back beside its own chat", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(2);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);
    expect(world.focusedTabId).toBe(tabs.a);

    await plugin.click(tabs.b!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main"]);
    expect(world.boards()).toHaveLength(0);
    expect(world.focusedTabId).toBe(tabs.b);

    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(2);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);
    expect(world.tabs.size).toBe(3);
    expect(world.focusedTabId).toBe(tabs.a);
    // The board loads again: Paseo cannot keep it while its pane is gone.
    expect(world.browsersOpened).toBe(2);
  });

  it("swaps boards in the same pane between chats that both have a canvas, without loading them again", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), c: ready("https://ink/c") });
    await plugin.click(tabs.a!);
    await plugin.click(tabs.c!);
    expect(world.panes).toHaveLength(2);
    const side = world.panes[1]!.id;
    expect(world.front(side)?.id).toBe(boardOf("c")?.id);

    await plugin.click(tabs.a!);
    expect(world.front(side)?.id).toBe(boardOf("a")?.id);
    await plugin.click(tabs.c!);
    expect(world.front(side)?.id).toBe(boardOf("c")?.id);
    expect(world.panes).toHaveLength(2);
    expect(world.browsersOpened).toBe(2);
    expect(world.focusedTabId).toBe(tabs.c);
  });

  it("keeps a board the user closed closed for its chat, until the pill opens it again", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    await plugin.click(tabs.a!);
    await plugin.close(boardOf("a")!.id);
    expect(world.panes).toHaveLength(1);

    await plugin.click(tabs.b!);
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(1);
    expect(world.browsersOpened).toBe(1);

    await plugin.tapPill(agents.a!);
    expect(world.panes).toHaveLength(2);
    expect(world.browsersOpened).toBe(2);
    // The tap was to look at the board: it keeps the focus.
    expect(world.focusedTabId).toBe(boardOf("a")?.id);

    // And it follows its chat again from then on.
    await plugin.click(tabs.b!);
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(2);
  });

  it("takes away what was behind a board the user closed, and brings that back with its own chat", async () => {
    const { world, plugin, tabs, boardOf, canvasPane } = setUp({ a: ready("https://ink/a"), c: ready("https://ink/c") });
    await plugin.click(tabs.a!);
    await plugin.click(tabs.c!);
    await plugin.click(tabs.a!);
    expect(world.front(canvasPane()?.id)?.id).toBe(boardOf("a")?.id);

    // On A, the user closes A's board: C's board, behind it, goes too.
    await plugin.close(boardOf("a")!.id);
    expect(world.panes).toHaveLength(1);
    expect(world.focusedTabId).toBe(tabs.a);

    await plugin.click(tabs.c!);
    expect(world.front(canvasPane()?.id)?.id).toBe(boardOf("c")?.id);
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(1);
  });

  it("takes the pane away when the chat's canvas is turned off, and shows it again once it is back on", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(2);
    await plugin.turnOff(agents.a!);
    expect(world.panes).toHaveLength(1);
    expect(world.focusedTabId).toBe(tabs.a);

    // Turned on again elsewhere: it shows with the chat's next focus.
    await plugin.newBoard(agents.a!, "https://ink/a");
    expect(world.panes).toHaveLength(1);
    await plugin.click(tabs.b!);
    await plugin.click(tabs.a!);
    expect(world.front(world.panes[1]?.id)?.id).toBe(boardOf("a")?.id);
  });

  it("leaves the pane to the user's own tabs in it", async () => {
    const { world, plugin, tabs } = setUp({ a: ready("https://ink/a"), b: OFF });
    await plugin.click(tabs.a!);
    const side = world.panes[1]!.id;
    // A terminal the user put behind the board.
    const terminal = world.add("paseo/terminal", { terminalId: "x" }, side);

    await plugin.click(tabs.b!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", side]);
    expect(world.front(side)?.id).toBe(terminal.id);
    expect(world.boards()).toHaveLength(0);
    expect(world.focusedTabId).toBe(tabs.b);
  });

  it("opens the canvas in Paseo's side pane when the workspace has other panes, so their widths come back as they were", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    world.addPane("right");
    world.add("paseo/terminal", { terminalId: "x" }, "right");
    await plugin.click(tabs.a!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", "right", world.sidePaneId]);
    expect(world.front(world.sidePaneId!)?.id).toBe(boardOf("a")?.id);

    await plugin.click(tabs.b!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", "right"]);
    await plugin.click(tabs.a!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", "right", world.sidePaneId]);
  });

  it("leaves the board beside another chat that is still on screen", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    // B, whose canvas is off, in a pane of its own beside A.
    world.addPane("right");
    world.layout.move(tabs.b!, { type: "pane", paneId: "right" });
    await plugin.click(tabs.a!);
    expect(world.front(world.sidePaneId!)?.id).toBe(boardOf("a")?.id);

    await plugin.click(tabs.b!);
    expect(world.focusedTabId).toBe(tabs.b);
    expect(world.front(world.sidePaneId!)?.id).toBe(boardOf("a")?.id);
    expect(world.browsersOpened).toBe(1);

    // Once A is off screen (B's tab brought into A's pane), B gets the width.
    world.layout.move(tabs.b!, { type: "pane", paneId: "main" });
    await plugin.click(tabs.b!);
    expect(world.sidePaneId).toBeNull();
    expect(world.boards()).toHaveLength(0);
  });

  it("keeps a card the user closed closed, where Paseo has no browser to show the board in", async () => {
    const { world, plugin, tabs } = setUp({ a: ready("https://ink/a"), b: OFF }, { desktop: false });
    await plugin.click(tabs.a!);
    expect(world.front(world.panes[1]?.id)?.panelId).toBe(CARD_PANEL);

    // Put away by the plugin, it comes back with the chat.
    await plugin.click(tabs.b!);
    expect(world.panes).toHaveLength(1);
    await plugin.click(tabs.a!);
    expect(world.front(world.panes[1]?.id)?.panelId).toBe(CARD_PANEL);

    // Closed by the user, it stays closed.
    await plugin.close(world.front(world.panes[1]!.id)!.id);
    await plugin.click(tabs.b!);
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(1);
  });

  it("takes a board the chat no longer uses away with the pane", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a"), b: OFF });
    await plugin.click(tabs.a!);
    // With the focus on the board, the chat gets a new board, and the user taps its pill.
    await plugin.click(boardOf("a")!.id);
    await plugin.newBoard(agents.a!, "https://ink/a2");
    await plugin.tapPill(agents.a!);
    expect(world.boards()).toHaveLength(2);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);

    await plugin.click(tabs.b!);
    expect(world.panes).toHaveLength(1);
    expect(world.boards()).toHaveLength(0);
  });

  it("brings a board kept in the chat's own pane beside it on a tap of the pill", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a") });
    await plugin.click(tabs.a!);
    world.layout.move(boardOf("a")!.id, { type: "pane", paneId: "main" });
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(1);

    await plugin.tapPill(agents.a!);
    expect(world.panes).toHaveLength(2);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);
    expect(world.browsersOpened).toBe(1);
  });

  it("shares one pane between chats side by side that both have a canvas, showing the focused chat's", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: ready("https://ink/b") });
    world.addPane("right");
    world.layout.move(tabs.b!, { type: "pane", paneId: "right" });
    await plugin.click(tabs.a!);
    const side = world.sidePaneId!;
    expect(world.front(side)?.id).toBe(boardOf("a")?.id);

    await plugin.click(tabs.b!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", "right", side]);
    expect(world.front(side)?.id).toBe(boardOf("b")?.id);
    expect(boardOf("a")?.paneId).toBe(side);

    await plugin.click(tabs.a!);
    expect(world.front(side)?.id).toBe(boardOf("a")?.id);
    expect(world.browsersOpened).toBe(2);
    expect(world.focusedTabId).toBe(tabs.a);
  });

  it("uses the pane already showing a canvas, not a new one, when the chats are split later", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: ready("https://ink/b") });
    await plugin.click(tabs.a!);
    const canvas = world.panes[1]!.id;
    // The user then puts B in a pane of its own.
    world.addPane("right");
    world.layout.move(tabs.b!, { type: "pane", paneId: "right" });
    await plugin.click(tabs.b!);
    expect(world.panes.map((pane) => pane.id)).toEqual(["main", canvas, "right"]);
    expect(world.front(canvas)?.id).toBe(boardOf("b")?.id);
  });

  it("keeps the board of a chat still on screen when the pane goes for a chat without a canvas", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), b: ready("https://ink/b"), c: OFF });
    world.addPane("right");
    world.layout.move(tabs.b!, { type: "pane", paneId: "right" });
    await plugin.click(tabs.b!);
    await plugin.click(tabs.a!);
    const side = world.sidePaneId!;
    expect(world.front(side)?.id).toBe(boardOf("a")?.id);

    // C, without a canvas, comes in front of A: A's board goes, B's stays for B.
    await plugin.click(tabs.c!);
    expect(boardOf("a")).toBeUndefined();
    expect(world.front(side)?.id).toBe(boardOf("b")?.id);
    expect(world.focusedTabId).toBe(tabs.c);

    // A's board comes back with A.
    await plugin.click(tabs.a!);
    expect(world.front(side)?.id).toBe(boardOf("a")?.id);
  });

  it("gives each chat its own card where Paseo has no browser, so each comes back with its chat", async () => {
    const { world, plugin, tabs, agents } = setUp({ a: ready("https://ink/a"), c: ready("https://ink/c") }, { desktop: false });
    const front = () => world.front(world.panes[1]?.id);
    await plugin.click(tabs.a!);
    expect(front()?.params.agentId).toBe(agents.a);
    await plugin.click(tabs.c!);
    expect(front()?.params.agentId).toBe(agents.c);
    await plugin.click(tabs.a!);
    expect(world.panes).toHaveLength(2);
    expect(front()?.params.agentId).toBe(agents.a);
    await plugin.click(tabs.c!);
    expect(front()?.params.agentId).toBe(agents.c);
    expect([...world.tabs.values()].filter((tab) => tab.panelId === CARD_PANEL)).toHaveLength(2);
  });

  it("brings a chat's canvas back when the user left the chat before its card opened the board", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a"), c: ready("https://ink/c") });
    // A takes focus and its card opens beside it; before the card hands over, the user goes to C.
    world.focus(tabs.a!);
    followChat(world.layout, { agentId: agents.a!, chatTabId: tabs.a!, boardUrl: null, off: false, focusAfter: tabs.a! });
    await plugin.click(tabs.c!);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("c")?.id);

    await plugin.click(tabs.a!);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);
    await plugin.click(tabs.c!);
    await plugin.click(tabs.a!);
    expect(world.front(world.panes[1]!.id)?.id).toBe(boardOf("a")?.id);
    expect(world.browsersOpened).toBe(2);
  });

  it("leaves a board the user keeps in the chat's own pane there", async () => {
    const { world, plugin, tabs, boardOf } = setUp({ a: ready("https://ink/a"), c: ready("https://ink/c") });
    await plugin.click(tabs.a!);
    await plugin.click(tabs.c!);
    world.layout.move(boardOf("a")!.id, { type: "pane", paneId: "main" });
    await plugin.click(tabs.a!);
    expect(boardOf("a")?.paneId).toBe("main");
    // C's board, beside A, goes; it comes back with C.
    expect(world.panes).toHaveLength(1);
    await plugin.click(tabs.a!);
    expect(boardOf("a")?.paneId).toBe("main");
    await plugin.click(tabs.c!);
    expect(world.front(world.panes[1]?.id)?.id).toBe(boardOf("c")?.id);
  });

  it("keeps a board the user closed closed, even one marked to come back (by another window, say)", async () => {
    const { world, plugin, tabs, agents, boardOf } = setUp({ a: ready("https://ink/a") });
    await plugin.click(tabs.a!);
    markRestore([agents.a!]);
    await plugin.close(boardOf("a")!.id);
    expect(world.boards()).toHaveLength(0);
    expect(world.panes).toHaveLength(1);
    expect(world.browsersOpened).toBe(1);
  });

  it("opens the board right beside its chat when the chat is in a pane of its own", async () => {
    const { world, plugin, agents, boardOf } = setUp({ a: OFF, d: ready("https://ink/d") });
    world.addPane("right");
    const chatD = world.add(CHAT_PANEL, { agentId: agents.d! }, "right");
    await plugin.click(chatD.id);
    expect(world.panes.map((pane) => pane.id).slice(0, 2)).toEqual(["main", "right"]);
    expect(world.panes).toHaveLength(3);
    expect(world.front(world.panes[2]!.id)?.id).toBe(boardOf("d")?.id);
    expect(world.focusedTabId).toBe(chatD.id);
  });
});
