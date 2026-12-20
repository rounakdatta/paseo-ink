// Shows a chat's board in Paseo's browser, in the canvas card's pane, and closes the card. Apart
// from the card so it can be tested against a layout that behaves as Paseo's does.

import type { PluginAgentPanelProps, PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { rememberBrowser, rememberedBrowser } from "./browsers";
import { BROWSER_PANEL } from "./follow";

export type OpenBrowser = NonNullable<NonNullable<PluginAgentPanelProps["navigation"]>["openBrowser"]>;

/**
 * Shows the board in a browser tab in this pane, reusing the chat's tab when it is still open.
 * Returns a cancel. `onFail` gets a sentence for the user when no browser tab turns up.
 */
export function handOver(
  layout: PluginWorkspaceLayout,
  openBrowser: OpenBrowser,
  input: { url: string; boardUrl: string; workspaceId: string; agentId: string; selfTabId: string; onFail(message: string): void },
): () => void {
  const { url, boardUrl, workspaceId, agentId, selfTabId, onFail } = input;
  // What had the focus gets it back: the chat the canvas just followed, say. When it was the card
  // itself (a tap on the pill), the board keeps it.
  const focused = layout.get().focusedTabId;
  const back = focused && focused !== selfTabId ? focused : null;
  const giveBack = () => {
    if (back) layout.focus(back);
  };
  const paneOf = (tabId: string) => layout.get().tabs.find((tab) => tab.id === tabId)?.paneId ?? null;
  const settle = (browserTabId: string) => {
    const pane = paneOf(selfTabId);
    if (pane && paneOf(browserTabId) !== pane) {
      try {
        layout.move(browserTabId, { type: "pane", paneId: pane });
      } catch {
        // It stays where Paseo put it; it is still on screen.
      }
    }
    layout.focus(browserTabId);
    layout.close(selfTabId);
    // Paseo brings a new browser tab forward right after telling listeners about it: once that is
    // done too, the focus goes back again.
    giveBack();
    void Promise.resolve().then(giveBack);
  };

  const known = rememberedBrowser(agentId, boardUrl);
  const existing = known ? layout.get().tabs.find((tab) => tab.panelId === BROWSER_PANEL && tab.params.browserId === known) : undefined;
  if (existing) {
    settle(existing.id);
    return () => {};
  }

  const before = new Set(layout.get().tabs.map((tab) => tab.id));
  const home = paneOf(selfTabId);
  const openedAt = Date.now();
  let done = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  let unsubscribe = () => {};
  const finish = () => {
    done = true;
    unsubscribe();
    for (const timer of timers) clearTimeout(timer);
  };
  const adopt = () => {
    if (done) return;
    const opened = layout.get().tabs.filter((tab) => !before.has(tab.id) && tab.panelId === BROWSER_PANEL);
    // Ours opens in this pane, which has focus. A browser tab elsewhere is taken only after a moment,
    // and only when it is the one new browser tab, so another chat's canvas or an agent's browser
    // opening at the same time is not mistaken for it.
    const elsewhere = opened.filter((tab) => tab.paneId !== home);
    const created = opened.find((tab) => tab.paneId === home) ?? (Date.now() - openedAt >= 1_500 && elsewhere.length === 1 ? elsewhere[0] : undefined);
    if (!created) return;
    finish();
    if (typeof created.params.browserId === "string") rememberBrowser(agentId, created.params.browserId, boardUrl);
    settle(created.id);
  };
  unsubscribe = layout.subscribe(adopt);
  timers.push(setTimeout(adopt, 2_000));
  timers.push(
    setTimeout(() => {
      adopt();
      if (done) return;
      finish();
      onFail("Paseo's browser did not open here. Open the board in Ink instead.");
    }, 15_000),
  );
  // New tabs open in the focused pane: make that this one.
  layout.focus(selfTabId);
  try {
    openBrowser({ url, workspaceId });
  } catch (error) {
    finish();
    giveBack();
    onFail(`Paseo's browser could not open the board (${error instanceof Error ? error.message : String(error)}). Open it in Ink instead.`);
    return finish;
  }
  return finish;
}

