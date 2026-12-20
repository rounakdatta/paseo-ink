import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { CUE_KIND, cueRow } from "./shared/cue";
import { disableRpc } from "./shared/rpc";
import { openCanvasPane, PANEL_ID } from "./client/canvas";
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
      // returnTo: the chat tab to give the focus back to once the board is on screen.
      params: z.object({ returnTo: z.string().optional() }),
      // One card per workspace: opening it for another chat shows that chat's canvas in its place.
      identity: () => "canvas",
      Component: CanvasPanel,
    }),
    client.addCommandCenterItem({
      id: "open",
      context: "agent",
      title: "Open this chat's canvas",
      icon: "PanelRight",
      keywords: ["canvas", "ink", "board", "architecture", "diagram"],
      onSelect: (context) => openCanvasPane(context.workspaceLayout, context.agent.id),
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
