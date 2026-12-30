// A single trusted peer over a private Unix socket (normally forwarded over SSH).
// There is no TCP listener, discovery, shell command, or plugin RPC for the wire protocol.
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import path from "node:path";
import { z } from "zod";
import { SourceSchema } from "../shared/rpc";

const Config = z.object({
  name: z.string().min(1).max(60),
  root: z.string().refine((root) => path.isAbsolute(root) && root !== "/"),
  // With no connect path this server listens inside its own 0700 directory.
  connect: z.string().refine((file) => path.isAbsolute(file)).optional(),
});
export type PeerConfig = z.infer<typeof Config>;

export function readPeer(dir: string): PeerConfig | null {
  const file = path.join(dir, "peer.json");
  if (!existsSync(file)) return null;
  try {
    return Config.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    console.warn("[ink] Invalid peer.json. Only local canvases are available.");
    return null;
  }
}

const Request = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list") }),
  z.object({ op: z.literal("preview"), source: SourceSchema }),
  z.object({ op: z.literal("take"), source: SourceSchema, tx: z.uuid() }),
  z.object({ op: z.literal("ack"), tx: z.uuid() }),
]);
export type Request = z.infer<typeof Request>;
export type Respond = (request: Request) => Promise<unknown>;
export interface Peer {
  connected(): boolean;
  request: Respond;
  close(): void;
}

const MAX_FRAME = 1024 * 1024;
const Envelope = z.object({ id: z.uuid(), request: Request.optional(), answer: z.unknown().optional() });
const unavailable = () => new Error("The other server is unavailable.");

export function link(dir: string, config: PeerConfig, respond: Respond): Peer {
  const pending = new Map<string, (value?: unknown) => void>();
  let current: Socket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const send = (socket: Socket, body: object) => {
    const line = JSON.stringify(body) + "\n";
    if (line.length > MAX_FRAME || socket.writableLength > MAX_FRAME) socket.destroy();
    else socket.write(line);
  };

  const attach = (socket: Socket) => {
    if (stopped || current) return void socket.destroy();
    current = socket;
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_FRAME) return void socket.destroy();
      let end = -1;
      while ((end = buffer.indexOf("\n")) !== -1) {
        try {
          const { id, request, answer } = Envelope.parse(JSON.parse(buffer.slice(0, end)));
          buffer = buffer.slice(end + 1);
          if (request) {
            void respond(request).then(
              (value) => send(socket, { id, answer: value }),
              () => socket.destroy(),
            );
          } else pending.get(id)?.(answer);
        } catch {
          socket.destroy();
          return;
        }
      }
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (current !== socket) return;
      current = null;
      for (const finish of pending.values()) finish();
    });
  };

  const dial = () => {
    const socket = createConnection(config.connect!);
    socket.on("error", () => socket.destroy());
    socket.once("connect", () => attach(socket));
    socket.once("close", () => {
      if (!stopped) retry = setTimeout(dial, 3000);
    });
  };
  const file = path.join(dir, "peer.sock");
  const server = config.connect ? null : createServer(attach);
  if (server) {
    if (existsSync(file) && lstatSync(file).isSocket()) unlinkSync(file);
    server.on("error", () => console.warn("[ink] Cannot listen on the private peer socket."));
    server.listen(file, () => chmodSync(file, 0o600));
  } else dial();

  return {
    connected: () => !!current && !current.destroyed,
    request: (request) => new Promise((resolve, reject) => {
      if (!current || current.destroyed) return reject(unavailable());
      const id = randomUUID();
      const timer = setTimeout(() => pending.get(id)?.(), request.op === "take" ? 45_000 : 12_000);
      pending.set(id, (answer) => {
        clearTimeout(timer);
        pending.delete(id);
        if (answer === undefined) reject(unavailable());
        else resolve(answer);
      });
      send(current, { id, request });
    }),
    close: () => {
      stopped = true;
      clearTimeout(retry);
      current?.destroy();
      server?.close();
    },
  };
}
