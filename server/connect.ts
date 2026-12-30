// Paseo gives a plugin its API only inside a hook or a call. After a restart neither may come for
// hours, and until then the other server would find no canvases here, and a question on a board would
// reach nobody. So the plugin connects by itself at the start. The client is the one in the daemon's
// own install, so the two always match.

import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { PluginHookContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHookContext["paseo"];

export interface Connection {
  api: PaseoApi;
  close(): void;
}

interface Client {
  connect(): Promise<void>;
  close(): Promise<void>;
}

/** Fails when Paseo does not answer (yet). */
export async function connect(env: NodeJS.ProcessEnv = process.env): Promise<Connection> {
  if (!env.PASEO_LISTEN) throw new Error("Paseo did not say where it listens");
  // A plugin's process runs the daemon's own script: from there the daemon's packages are found.
  const load = createRequire(process.argv[1]);
  const { createHostClient } = load("@getpaseo/client/node") as { createHostClient(address: string, config: object): Client };
  const { createPaseoApi } = load("@getpaseo/client") as { createPaseoApi(client: Client): PaseoApi };
  const client = createHostClient(env.PASEO_LISTEN, {
    clientId: `ink-${randomUUID()}`,
    clientType: "cli",
    ...(env.PASEO_PASSWORD ? { password: env.PASEO_PASSWORD } : {}),
    reconnect: { enabled: true },
    suppressSendErrors: true,
  });
  const close = () => void client.close().catch(() => undefined);
  try {
    await client.connect();
  } catch (error) {
    close();
    throw error;
  }
  return { api: createPaseoApi(client), close };
}
