// The plugin's own messages in a chat, shown as a quiet row instead of a message the user typed.

import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { z } from "zod";

export const cueRowSchema = z.object({ kind: z.enum(["on", "ask", "public", "continue"]), line: z.string(), detail: z.string().nullable() });

export function CueRow({ item, theme }: PluginTimelineItemProps<z.infer<typeof cueRowSchema>>) {
  const { kind, line, detail } = item.data;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 6 }}>
      <Icon name={kind === "ask" ? "MessageCircleQuestion" : "PenTool"} size={14} color={theme.colors.foregroundMuted} />
      <View style={{ flexShrink: 1, gap: 4 }}>
        {/* A question is shown whole, with what was marked: it came from the board, and the agent reads all of it. */}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }} numberOfLines={kind === "ask" ? undefined : 2}>
          {line}
        </Text>
        {detail ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, opacity: 0.85 }}>{detail}</Text> : null}
      </View>
    </View>
  );
}
