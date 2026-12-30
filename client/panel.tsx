// The canvas pane. On desktop it hands over at once to Paseo's own browser, showing the live
// board in the same pane, and closes itself. Elsewhere (phone, web) it says where the board is.

import { openExternalUrl, useRpc, useWorkspaceLayout, type PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { disableRpc, enableRpc, unclaimed } from "../shared/rpc";
import { useCanvas } from "./canvas";
import { handOver } from "./hand-over";

export function CanvasPanel(props: PluginAgentPanelProps) {
  // One card per chat. Should a card from before 0.1.2 (one per workspace) be shown for another
  // chat, that chat gets a fresh card, never the last chat's state or hand-over.
  return <Card key={props.params.agentId} {...props} />;
}

function Card({ params, workspaceId, navigation, tab, theme }: PluginAgentPanelProps) {
  const { agentId } = params;
  const { state } = useCanvas(agentId);
  const layout = useWorkspaceLayout(workspaceId);
  // A card another tab covers waits: handing over would bring it back to the front.
  const inFront = useWorkspaceLayout(workspaceId, (layoutState) => layoutState.panes.some((pane) => pane.activeTabId === tab.id));
  // Paseo keeps a workspace the user has left mounted, but hidden (no size): a card there waits too,
  // as Paseo's browser would bring that workspace back on screen.
  const [shown, setShown] = useState(false);
  const onLayout = (event: LayoutChangeEvent) => setShown(event.nativeEvent.layout.width > 0 && event.nativeEvent.layout.height > 0);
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
    if (!inFront || !shown || !state?.openUrl || !boardUrl || !openBrowser || handedFor.current === boardUrl) return;
    cancel.current?.();
    handedFor.current = boardUrl;
    setFailed(null);
    cancel.current = handOver(layout, openBrowser, { url: state.openUrl, boardUrl, workspaceId, agentId, selfTabId: tab.id, onFail: setFailed });
  }, [inFront, shown, state?.openUrl, state?.boardUrl, openBrowser, layout, workspaceId, agentId, tab.id]);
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

  const body = () => {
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
    const title = unclaimed(state) ? "Claim the board" : state.phase === "public" ? "The board is not private" : state.phase === "error" ? "Canvas" : "This chat's canvas";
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
  };

  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      {body()}
    </View>
  );
}
