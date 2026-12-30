// Messages the plugin sends into a chat start with a marker line and carry a message id starting
// with "ink-", so the app shows them as a quiet row instead of a message the user typed. The agent
// reads the whole text.

export const CUE_KIND = "ink-cue";

const MARKER = /^\[ink:(on|ask|public|continue)\]\n/;

export type CueKind = "on" | "ask" | "public" | "continue";

export function cue(kind: CueKind, body: string): string {
  return `[ink:${kind}]\n${body}`;
}

export function parseCue(text: string): { kind: CueKind; body: string } | null {
  const match = MARKER.exec(text);
  if (!match) return null;
  return { kind: match[1] as CueKind, body: text.slice(match[0].length) };
}

/** One `Name: "json string"` line of an ask cue, decoded. */
function field(body: string, name: string): string | null {
  const line = body.split("\n").find((candidate) => candidate.startsWith(`${name}: `));
  if (!line) return null;
  try {
    const value: unknown = JSON.parse(line.slice(name.length + 2));
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** What an ask cue carries from the board: the question, and the text of what was marked. */
export function parseAsk(body: string): { question: string; marked: string | null } | null {
  const question = field(body, "Question");
  return question === null ? null : { question, marked: field(body, "Marked") };
}

export type CueRowData = {
  kind: CueKind;
  line: string;
  /** For a question: everything the board sent with it, shown whole. */
  detail: string | null;
};

/** The row for a chat message, if it is one of the plugin's own. */
export function cueRow(item: { text: string; messageId?: string }): CueRowData | null {
  if (!item.messageId?.startsWith("ink-")) return null;
  const parsed = parseCue(item.text);
  if (!parsed) return null;
  if (parsed.kind === "ask") {
    const ask = parseAsk(parsed.body);
    return ask
      ? { kind: "ask", line: `Question on the canvas: ${JSON.stringify(ask.question)}`, detail: ask.marked ? `Marked: ${ask.marked}` : null }
      : { kind: "ask", line: "A question was pinned to the canvas", detail: parsed.body };
  }
  if (parsed.kind === "continue") return { kind: "continue", line: "Canvas moved here · reading the handover", detail: null };
  if (parsed.kind === "public") return { kind: "public", line: "The canvas is not private; drawing waits", detail: null };
  return { kind: "on", line: "Canvas on: drawing this chat's system beside the conversation", detail: null };
}
