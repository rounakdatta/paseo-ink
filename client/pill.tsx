// The pill above every chat's composer: open its board or choose a canvas for an empty chat.
// While the chat is visible, it also keeps the pane beside it this chat's, or none (follow.ts).

import { useWorkspaceLayout, type PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { unclaimed, type CanvasState } from "../shared/rpc";
import { openCanvas, useCanvas, useEnable, useFollowChat } from "./canvas";
import { CanvasPicker } from "./picker";

function labelFor(state: CanvasState | null): string {
  if (state && unclaimed(state)) return "Canvas · claim it";
  switch (state?.phase) {
    case "public":
      return "Canvas · not private";
    case "error":
      return "Canvas · problem";
    default:
      return "Canvas";
  }
}

export function CanvasPill({ agentId, workspaceId, layout: host, openPopover }: PluginComposerPillItemProps) {
  const { state, failed } = useCanvas(agentId);
  const enable = useEnable();
  const layout = useWorkspaceLayout(workspaceId);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  useFollowChat(workspaceId, agentId, state, host);
  // Until the daemon answers there is nothing to show; if it cannot answer, the pill still works.
  if (!state && !failed) return null;
  const phase = state?.phase ?? "off";
  const on = phase !== "off";
  return (
    <ComposerPill
      icon={on ? "PanelRight" : "PenTool"}
      label={labelFor(state)}
      title={on ? state?.message ?? "Open this chat's canvas" : "Create or continue a canvas"}
      disabled={busy}
      onPress={async () => {
        if (phase === "off" && !state?.boardUrl) return openPopover(CanvasPicker);
        // Off, broken, or still waiting for the claim: (re)start it. The daemon reuses the board when it can.
        let boardUrl = state?.boardUrl ?? null;
        if (phase === "off" || phase === "error" || phase === "claiming") {
          setBusy(true);
          try {
            const next = await enable({ agentId });
            if (next.phase === "error") {
              toast.error(next.message ?? "Could not make a board");
              return;
            }
            boardUrl = next.boardUrl;
          } catch (error) {
            toast.error(`Could not turn the canvas on: ${error instanceof Error ? error.message : String(error)}`);
            return;
          } finally {
            setBusy(false);
          }
        }
        openCanvas(layout, agentId, boardUrl, host);
      }}
    />
  );
}
