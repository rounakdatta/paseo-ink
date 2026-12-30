// The tools a chat's agent draws with. Every chat has them; they work only while the user has the
// canvas on for that chat and Ink has just confirmed the board is claimed and private.

import { defineAgentTool, type AgentToolDefinition, type AgentToolResult } from "@getpaseo/plugin/server";
import { z } from "zod";
import { GUIDE } from "./guide";
import { Ink, InkError } from "./ink";
import type { BoardRecord } from "./store";

export interface ToolDeps {
  ink: Ink;
  /** The chat's board if the agent may use it right now, or the refusal to give instead. */
  usable(agentId: string): Promise<BoardRecord | AgentToolResult>;
  during<T>(record: BoardRecord, run: () => Promise<T>): Promise<T>;
  /** Called after a write lands, with the operations written. */
  wrote(record: BoardRecord, ops: Record<string, unknown>[]): void;
}

export const REFUSALS = {
  off: "The canvas is off for this chat. The user turns it on with the Canvas pill above the message box.",
  claiming: "The board is not ready: it waits for the user to claim it with their Ink login. Draw nothing until then; you will be told when it is ready.",
  shared:
    "The board is not private right now (it is published, open to link holders, or behind a join code), so the canvas is paused. Draw nothing; it works again once the user makes the board private in Ink's Share menu.",
  gone: "Ink no longer has this board. The user can start a new one with the Canvas pill.",
  unconfirmed: "Could not confirm with Ink that the board is still private, so nothing was done. Try again in a minute.",
} as const;

export function refusal(text: string): AgentToolResult {
  return { isError: true, text };
}

function failure(error: unknown): AgentToolResult {
  const message = error instanceof InkError || error instanceof Error ? error.message : String(error);
  return { isError: true, text: message };
}

const MAX_TEXT = 60_000;

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (cut at ${MAX_TEXT} characters; read the outline, or ask for less)` : text;
}

const isBoard = (value: BoardRecord | AgentToolResult): value is BoardRecord => "boardId" in value;

export const TOOL_NAMES = ["ink_canvas_guide", "ink_canvas_read", "ink_canvas_write", "ink_canvas_schema", "ink_canvas_answer_ask"] as const;

export function canvasTools(deps: ToolDeps): AgentToolDefinition[] {
  return [
    defineAgentTool({
      name: "ink_canvas_guide",
      title: "Canvas guide",
      description: "How to draw this chat's system on its canvas (layout, components, PR chips, trackers, keys, prompts). Read it before your first write.",
      input: z.object({}),
      execute: () => ({ text: GUIDE }),
    }),
    defineAgentTool({
      name: "ink_canvas_read",
      title: "Read the canvas",
      description:
        "Read this chat's canvas. The default is a compact outline with every object's handle (#a7f2). format \"json\" gives full objects; geometry true adds positions and sizes.",
      input: z.object({
        format: z.enum(["outline", "json"]).optional(),
        geometry: z.boolean().optional(),
      }),
      execute: async (input, context) => {
        const record = await deps.usable(context.agent.id);
        if (!isBoard(record)) return record;
        try {
          return { text: clip(await deps.during(record, () => deps.ink.read(record.boardId, record.token, input))) };
        } catch (error) {
          return failure(error);
        }
      },
    }),
    defineAgentTool({
      name: "ink_canvas_write",
      title: "Write to the canvas",
      description:
        "Apply operations to this chat's canvas as one transaction: create, update, delete, connect, reparent (the ops of https://get.ink/start). Give new objects a ref to point at them later in the same call. Place objects relative to each other, as ink_canvas_guide shows. Nothing is applied when any operation fails; the error names it and how to fix it.",
      input: z.object({
        summary: z.string().max(200).describe("What this write does, in a few words. Shown on the board's history."),
        ops: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
      }),
      execute: async (input, context) => {
        const record = await deps.usable(context.agent.id);
        if (!isBoard(record)) return record;
        try {
          const result = await deps.during(record, () => deps.ink.write(record.boardId, record.token, input));
          deps.wrote(record, input.ops);
          return { text: JSON.stringify(result) };
        } catch (error) {
          return failure(error);
        }
      },
    }),
    defineAgentTool({
      name: "ink_canvas_schema",
      title: "Canvas object types",
      description: "The exact props of Ink object types, such as [\"ink/note@1\", \"ink/button@1\"]. Without types, lists every type with a one-line summary.",
      input: z.object({ types: z.array(z.string()).max(30).optional() }),
      execute: async (input) => {
        try {
          const all = (await deps.ink.primitives()) as { primitives?: unknown };
          // Ink sends the primitives as a list or as a map keyed by type, depending on the release.
          const raw = all.primitives ?? [];
          const primitives = (Array.isArray(raw) ? raw : Object.values(raw as object)) as { type: string; label?: string; category?: string }[];
          if (!input.types?.length) {
            return { text: primitives.map((p) => `${p.type}  ${p.label ?? ""}${p.category ? ` (${p.category})` : ""}`).join("\n") };
          }
          const wanted = new Set(input.types);
          return { text: JSON.stringify(primitives.filter((p) => wanted.has(p.type)), null, 1) };
        } catch (error) {
          return failure(error);
        }
      },
    }),
    defineAgentTool({
      name: "ink_canvas_answer_ask",
      title: "Close a question asked on the canvas",
      description:
        "Close a question someone pinned to the canvas, after writing your answer onto the board with ink_canvas_write (a frame placed near the ask's anchor and connected to it). Name your reply's handles in responseIds.",
      input: z.object({ askId: z.string().min(1), responseIds: z.array(z.string().min(1)).min(1).max(20) }),
      execute: async (input, context) => {
        const record = await deps.usable(context.agent.id);
        if (!isBoard(record)) return record;
        try {
          await deps.during(record, () => deps.ink.answerAsk(record.boardId, record.token, input.askId, input.responseIds.map((id) => id.replace(/^#/, ""))));
          return { text: "Closed. The asker's \"jump to reply\" lands on your answer." };
        } catch (error) {
          return failure(error);
        }
      },
    }),
  ];
}
