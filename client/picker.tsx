// A popover on desktop, a sheet on a phone. No board is created just by looking.
import { useRpc, useWorkspaceLayout, type PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { continueRpc, listRpc, MAX_NOTE, previewRpc, type Choice, type Choices } from "../shared/rpc";
import { openCanvas, useEnable } from "./canvas";

export function CanvasPicker({ agentId, workspaceId, layout, theme, close }: PluginComposerPillPopoverProps) {
  const workspace = useWorkspaceLayout(workspaceId);
  const list = useRpc(listRpc);
  const preview = useRpc(previewRpc);
  const move = useRpc(continueRpc);
  const create = useEnable();
  const [data, setData] = useState<Choices | null>(null);
  const [choice, select] = useState<Choice | null>(null);
  const [filter, search] = useState("");
  const [note, edit] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [attempt, retry] = useState(0);
  const mounted = useRef(false);
  const load = useRef(list);
  load.current = list;
  useEffect(() => {
    mounted.current = true;
    let current = true;
    void load.current({ agentId }).then(
      (result) => { if (current) setData(result); },
      () => { if (current) fail("Couldn’t load canvases. Try again."); },
    );
    return () => { mounted.current = current = false; };
  }, [agentId, attempt]);

  const choose = async (source: Choice) => {
    wait(true);
    fail("");
    edit("");
    select(source);
    try {
      const result = await preview({ agentId, source });
      if (result.error) { select(null); fail(result.error); }
      else edit(result.note);
    } catch { select(null); fail("Couldn’t load the handover. Try again."); }
    finally { wait(false); }
  };

  const open = async () => {
    if (busy) return;
    wait(true);
    fail("");
    try {
      const state = choice ? await move({ agentId, source: choice, note }) : await create({ agentId });
      if (!mounted.current) return;
      if (state.phase === "error") { fail(state.message ?? "Couldn’t open this canvas."); return; }
      close();
      openCanvas(workspace, agentId, state.boardUrl, layout);
    } catch { fail("Couldn’t confirm the change. Reopen Canvas to check."); }
    finally { wait(false); }
  };

  const c = theme.colors;
  const title = { color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" as const };
  const body = { color: c.foregroundMuted, fontSize: 13, lineHeight: 18 };
  const field = { color: c.foreground, fontSize: 14, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border };
  const action = (name: string, run: () => void, icon: string, primary = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={run} disabled={busy}
      style={({ pressed }: { pressed: boolean }) => ({
        flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 10, minHeight: 44, borderRadius: 8,
        opacity: busy ? 0.6 : 1, backgroundColor: primary ? c.accent : pressed ? c.surface2 : c.surface1,
      })}>
      <Icon name={icon} size={16} color={primary ? c.accentForeground : c.foreground} />
      <Text style={[title, primary && { color: c.accentForeground }]}>{name}</Text>
    </Pressable>
  );
  const matches = data?.choices.filter((row) =>
    [row.title, row.chat, row.remote ? data.peer : "", row.agentId].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const refresh = () => { fail(""); setData(null); retry((n) => n + 1); };
  return (
    <ScrollView style={{ maxHeight: layout.compact ? 440 : 460, width: layout.compact ? "100%" : 320, maxWidth: "100%" }}
      contentContainerStyle={{ padding: 12, gap: 10 }} keyboardShouldPersistTaps="handled">
      {choice ? (
        <>
          {action("All canvases", () => { select(null); fail(""); edit(""); }, "ChevronLeft")}
          <View style={{ gap: 2 }}>
            <Text style={title}>{choice.title}</Text>
            <Text style={body}>{[choice.remote ? data?.peer : "This server", choice.chat !== choice.title && choice.chat, choice.agentId.slice(0, 8)].filter(Boolean).join(" · ")}</Text>
          </View>
          <Text style={body}>Future questions will come here. The previous chat keeps its history and gives up editing.</Text>
          <Text style={title}>Handover</Text>
          <Text style={body}>Edit the note before sending it to this chat. Clear it to move just the board.</Text>
          <TextInput multiline accessibilityLabel="Handover" value={note} onChangeText={edit} editable={!busy}
            maxLength={MAX_NOTE} placeholder="Decisions, open work, next steps…" placeholderTextColor={c.foregroundMuted}
            style={[field, { height: 104, textAlignVertical: "top" }]} />
          {action(busy ? "Please wait…" : "Move here", open, "ArrowRight", true)}
        </>
      ) : (
        <>
          {action("Create a new canvas", open, "Plus")}
          {!data && !error ? <Text style={body}>Finding canvases…</Text> : null}
          {data?.choices.length ? <Text style={[title, { marginTop: 4 }]}>Continue an existing canvas</Text> : null}
          {(data?.choices.length ?? 0) > 5 || filter ? (
            <TextInput accessibilityLabel="Find a canvas" placeholder="Find a canvas" placeholderTextColor={c.foregroundMuted}
              value={filter} onChangeText={search} style={field} />
          ) : null}
          {matches?.map((row) => (
            <Pressable key={String(row.remote) + row.agentId} accessibilityRole="button" disabled={busy || row.busy}
              onPress={() => void choose(row)}
              style={({ pressed }: { pressed: boolean }) => ({
                flexDirection: "row", alignItems: "center", padding: 8, gap: 10, borderRadius: 8, minHeight: 48,
                backgroundColor: pressed ? c.surface2 : c.surface0,
              })}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={title}>{row.title}</Text>
                <Text style={body}>{[row.remote ? data?.peer : "This server", row.chat !== row.title && row.chat,
                  row.archived && "Archived", row.busy && "In use", row.agentId.slice(0, 8)].filter(Boolean).join(" · ")}</Text>
              </View>
              {!row.busy && <Icon name="ChevronRight" size={16} color={c.foregroundMuted} />}
            </Pressable>
          ))}
          {filter && !matches?.length ? <Text style={body}>No matching canvases</Text> : null}
          {data?.unavailable && <Text style={body}>Some canvases are unavailable. Check the connection and try again.</Text>}
        </>
      )}
      {error ? <Text accessibilityRole="alert" style={[body, { color: c.statusDanger }]}>{error}</Text> : null}
      {!choice && (error || data?.unavailable || data?.choices.some((row) => row.busy)) ? action("Refresh", refresh, "RefreshCw") : null}
    </ScrollView>
  );
}
