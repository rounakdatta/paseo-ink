import type { PluginClientContext } from "@getpaseo/plugin/client";
import { CUE_KIND, cueRow } from "./shared/cue";
import { disableRpc, enableRpc } from "./shared/rpc";
import { openCanvas, PANEL_ID } from "./client/canvas";
import { CueRow, cueRowSchema } from "./client/cue-row";
import { CanvasPanel } from "./client/panel";
import { CanvasPill } from "./client/pill";

export default function ink(client: PluginClientContext) {
  const cleanups = [
    client.addComposerPillItem({ id: "canvas", title: "Canvas", Component: CanvasPill }),
    client.addAgentPanel({
      id: PANEL_ID,
      title: "Canvas",
      icon: "PenTool",
      locations: ["workspace"],
      minWidth: 480,
      // No identity: one card per chat, like its board, so a chat's card is never handed to another.
      Component: CanvasPanel,
    }),
    client.addCommandCenterItem({
      id: "open",
      context: "agent",
      title: "Open or create this chat's canvas",
      icon: "PanelRight",
      keywords: ["canvas", "ink", "board", "architecture", "diagram"],
      // As the pill does: on if it is off, then beside the chat. A canvas that is on already is only
      // looked at again (the daemon reuses the board).
      onSelect: async (context) => {
        const canvas = await context.rpc(enableRpc, { agentId: context.agent.id });
        // Paseo shows a command's error as a toast.
        if (canvas.phase === "error") throw new Error(canvas.message ?? "Could not make a board");
        openCanvas(context.workspaceLayout, context.agent.id, canvas.boardUrl, { compact: false, platform: "web" });
      },
    }),
    client.addCommandCenterItem({
      id: "off",
      context: "agent",
      title: "Turn the canvas off for this chat",
      icon: "PenOff",
      keywords: ["canvas", "ink", "board"],
      onSelect: async (context) => {
        await context.rpc(disableRpc, { agentId: context.agent.id });
      },
    }),
    client.addTimelineRenderer({ kind: CUE_KIND, version: 1, schema: cueRowSchema, Component: CueRow }),
    client.addTimelineTransformer({
      id: "ink-cues",
      query: { itemType: "user_message" },
      // Only the plugin's own messages (their ids start with "ink-"), never text someone typed.
      transform: ({ item }) => {
        const row = cueRow(item);
        return row ? { items: [{ type: "plugin", kind: CUE_KIND, version: 1, data: row }] } : undefined;
      },
    }),
  ];
  return () => {
    for (const cleanup of cleanups) void cleanup();
  };
}
