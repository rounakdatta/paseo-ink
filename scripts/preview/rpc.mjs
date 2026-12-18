// Calls one of the plugin's RPCs on the preview daemon, as the app would:
//   scripts/preview/rpc.sh ink.canvas.enable '{"agentId":"..."}'
import { createHostClient } from "@getpaseo/client/node";

const [method, json = "{}"] = process.argv.slice(2);
const client = createHostClient(process.env.PASEO_LISTEN, {
  clientId: "ink-preview",
  clientType: "cli",
  password: process.env.PASEO_PASSWORD,
});
await client.connect();
try {
  console.log(JSON.stringify(await client.invokePluginRpc("ink", method, JSON.parse(json)), null, 2));
} finally {
  await client.close();
}
