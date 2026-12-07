import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAppHandler } from "./app";
import { AppDatabase } from "./db";
import { RelayEngine } from "./domain/relayEngine";

const currentDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(currentDir, "../..");
const dbPath = process.env.ROUNDTABLE_DB_PATH ?? resolve(projectRoot, "data/roundtable.sqlite");
const publicDir = resolve(projectRoot, "public");
const port = Number(process.env.PORT ?? 3456);
const hostname = process.env.HOST ?? "0.0.0.0";

const db = new AppDatabase(dbPath);
const relay = new RelayEngine(db);
const handler = createAppHandler({ db, relay, publicDir });

const server = Bun.serve({
  hostname,
  port,
  idleTimeout: 255,
  fetch: handler,
});

console.log(`Roundtable server running at http://localhost:${server.port}`);
