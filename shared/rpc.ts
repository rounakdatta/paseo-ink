// Contracts between the app and the plugin's server process.

import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * - `off`: this chat has no canvas (or it was turned off).
 * - `claiming`: the board exists and waits to be claimed with the user's Ink login. Nothing is drawn yet.
 * - `ready`: claimed, private, and the agent can draw.
 * - `public`: claimed, but its link lets other people in. The agent waits until it is private again.
 * - `error`: the board could not be made, or Ink no longer has it; `message` says why.
 */
export const CanvasPhaseSchema = z.enum(["off", "claiming", "ready", "public", "error"]);
export type CanvasPhase = z.infer<typeof CanvasPhaseSchema>;

export const CanvasStateSchema = z.object({
  agentId: z.string(),
  phase: CanvasPhaseSchema,
  /** The board as its owner opens it. */
  boardUrl: z.string().nullable(),
  /** What the pane should open: the board, claiming it on the way while it is unclaimed. */
  openUrl: z.string().nullable(),
  message: z.string().nullable(),
});
export type CanvasState = z.infer<typeof CanvasStateSchema>;

/** The user still has to claim this board. One that moved here is claimed already: it is only being checked. */
export const unclaimed = (state: CanvasState): boolean => state.phase === "claiming" && state.openUrl !== state.boardUrl;

const AgentInput = z.object({ agentId: z.string().min(1) });

/** The canvas of one chat, now and on every change. `attempt` only makes the app subscribe again. */
export const canvasWatch = defineSubscription({
  name: "ink.canvas.watch",
  input: AgentInput.extend({ attempt: z.number().int().min(0).optional() }),
  event: CanvasStateSchema,
});

/** Turns the canvas on: reuses the chat's board when it has one, else makes one. */
export const enableRpc = defineRpc({ name: "ink.canvas.enable", input: AgentInput, output: CanvasStateSchema });

/** Turns the canvas off. The board stays in the user's Ink account. */
export const disableRpc = defineRpc({ name: "ink.canvas.disable", input: AgentInput, output: CanvasStateSchema });

// Only chat handles and labels go in the picker. The epoch prevents a stale picker
// from taking a *different* canvas that has since come to this chat.
export const SourceSchema = z.object({
  agentId: z.string().min(1).max(160),
  epoch: z.string().min(1).max(64),
  remote: z.boolean(),
});
export type Source = z.infer<typeof SourceSchema>;
export const ChoiceSchema = SourceSchema.extend({
  title: z.string().max(180),
  chat: z.string().max(180),
  archived: z.boolean(),
  busy: z.boolean(),
  updated: z.string(),
});
export type Choice = z.infer<typeof ChoiceSchema>;
export const ChoicesSchema = z.object({
  choices: z.array(ChoiceSchema),
  peer: z.string().nullable(),
  unavailable: z.boolean(),
});
export type Choices = z.infer<typeof ChoicesSchema>;
export const MAX_NOTE = 2000;
export const PreviewSchema = z.object({ note: z.string().max(MAX_NOTE), error: z.string().nullable() });
export const listRpc = defineRpc({ name: "ink.canvas.list", input: AgentInput, output: ChoicesSchema });
export const previewRpc = defineRpc({
  name: "ink.canvas.preview", input: AgentInput.extend({ source: SourceSchema }), output: PreviewSchema,
});
export const continueRpc = defineRpc({
  name: "ink.canvas.continue",
  input: AgentInput.extend({ source: SourceSchema, note: z.string().max(MAX_NOTE) }),
  output: CanvasStateSchema,
});
