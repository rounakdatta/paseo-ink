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
