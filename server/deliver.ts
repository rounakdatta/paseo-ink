// The plugin's messages into a chat. Each has a fixed id, and Paseo keeps one copy per id: in the
// queue until it is delivered, and as a receipt after. So a retry, even after a restart, is safe.

import type { PluginHookContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHookContext["paseo"];

/** Queues `text` behind any running turn, never interrupting it. */
export async function deliver(paseo: PaseoApi, agentId: string, messageId: string, text: string): Promise<"sent" | "already"> {
  try {
    await paseo.agents.ref(agentId).send(text, { messageId, activeTurnBehavior: "queue" });
    return "sent";
  } catch (error) {
    // A copy with this id was queued or delivered with other text, or its delivery is in doubt
    // after a crash: either way, sending it again could double it.
    if (error instanceof Error && /agent_request_key_conflict|agent_request_outcome_unknown/.test(error.message)) return "already";
    throw error;
  }
}
