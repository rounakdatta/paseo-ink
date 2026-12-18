import type { PluginServerContext } from "@getpaseo/plugin/server";
import { startInk } from "./server/app";

export default function ink(server: PluginServerContext) {
  return startInk(server);
}
