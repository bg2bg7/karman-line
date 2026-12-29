import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMatchServer } from "./server.js";

export const SERVER_VERSION = "0.1.0";

export * from "./protocol.js";
export * from "./room.js";
export * from "./server.js";

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "0.0.0.0";
  void createMatchServer({ port, host }).then((srv) => {
    console.log(`[karman-line server] listening on ws://${host}:${srv.port}`);
  });
}
