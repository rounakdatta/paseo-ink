// The canvas pane. On desktop it hands over at once to Paseo's own browser, showing the live
// board in the same pane, and closes itself. Elsewhere (phone, web) it says where the board is.

import { openExternalUrl, useRpc, useWorkspaceLayout, type PluginAgentPanelProps, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { disableRpc, enableRpc } from "../shared/rpc";
import { rememberBrowser, rememberedBrowser, useCanvas } from "./canvas";

const BROWSER_PANEL = "paseo/browser";

type OpenBrowser = NonNullable<NonNullable<PluginAgentPanelProps["navigation"]>["openBrowser"]>;

/**
 * Shows the board in a browser tab in this pane, reusing the chat's tab when it is still open.
 * Returns a cancel. `onFail` gets a sentence for the user when no browser tab turns up.
 */
function handOver(
  layout: PluginWorkspaceLayout,
  openBrowser: OpenBrowser,
  input: { url: string; boardUrl: string; workspaceId: string; agentId: string; selfTabId: string; returnTo?: string; onFail(message: string): void },
): () => void {
  const { url, boardUrl, workspaceId, agentId, selfTabId, returnTo, onFail } = input;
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
    // Opened because a chat took focus: the board is on screen, the focus goes back to the chat.
    if (returnTo) layout.focus(returnTo);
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
    onFail(`Paseo's browser could not open the board (${error instanceof Error ? error.message : String(error)}). Open it in Ink instead.`);
  }
  return finish;
}

export function CanvasPanel({ params, workspaceId, navigation, tab, theme }: PluginAgentPanelProps<{ returnTo?: string }>) {
  const { agentId, returnTo } = params;
  const { state } = useCanvas(agentId);
  const layout = useWorkspaceLayout(workspaceId);
  const disable = useRpc(disableRpc);
  const enable = useRpc(enableRpc);
  const openBrowser = navigation?.openBrowser;
  const cancel = useRef<(() => void) | null>(null);
  const handedFor = useRef<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // Hand over once per board, with the first link the daemon gives for it (a claim turning the
  // board ready changes the link, not the board). Only closing this pane, or a new board, cancels it.
  useEffect(() => {
    const boardUrl = state?.boardUrl;
    if (!state?.openUrl || !boardUrl || !openBrowser || handedFor.current === boardUrl) return;
    cancel.current?.();
    handedFor.current = boardUrl;
    setFailed(null);
    cancel.current = handOver(layout, openBrowser, { url: state.openUrl, boardUrl, workspaceId, agentId, selfTabId: tab.id, returnTo, onFail: setFailed });
  }, [state?.openUrl, state?.boardUrl, openBrowser, layout, workspaceId, agentId, returnTo, tab.id]);
  useEffect(() => () => cancel.current?.(), []);

  const styles = useMemo(
    () => ({
      root: { flex: 1, padding: 24, gap: 14, backgroundColor: theme.colors.surface0 },
      title: { color: theme.colors.foreground, fontSize: 17, fontWeight: "600" as const },
      body: { color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 },
      button: { alignSelf: "flex-start" as const, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 8, backgroundColor: theme.colors.accent },
      buttonText: { color: theme.colors.accentForeground, fontSize: 14, fontWeight: "600" as const },
      quiet: { alignSelf: "flex-start" as const, paddingVertical: 6 },
      quietText: { color: theme.colors.foregroundMuted, fontSize: 13, textDecorationLine: "underline" as const },
    }),
    [theme],
  );

  if (!state) return <Loading />;
  if (state.phase === "off") {
    return (
      <View style={styles.root}>
        <Text style={styles.title}>The canvas is off</Text>
        <Text style={styles.body}>Turn it on with the Canvas pill above the message box.</Text>
      </View>
    );
  }
  // The browser is on its way into this pane.
  if (openBrowser && state.openUrl && !failed) return <Loading />;
  const title = state.phase === "ready" ? "This chat's canvas" : state.phase === "claiming" ? "Claim the board" : state.phase === "public" ? "The board is not private" : "Canvas";
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{failed ?? state.message ?? "The board opens in Ink. Paseo's desktop app shows it right here, beside the chat."}</Text>
      {state.openUrl ? (
        <Pressable accessibilityRole="link" style={styles.button} onPress={() => void openExternalUrl(state.openUrl!)}>
          <Text style={styles.buttonText}>Open in Ink</Text>
        </Pressable>
      ) : state.phase === "error" ? (
        <Pressable accessibilityRole="button" style={styles.button} onPress={() => void enable({ agentId }).catch(() => undefined)}>
          <Text style={styles.buttonText}>Start a new board</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" style={styles.quiet} onPress={() => void disable({ agentId })}>
        <Text style={styles.quietText}>Turn the canvas off for this chat</Text>
      </Pressable>
    </View>
  );
}
