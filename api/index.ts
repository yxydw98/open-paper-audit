import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express } from "express";
import { loadConfig } from "../server/src/config.js";
import { initSchema, openDatabase } from "../server/src/db.js";
import { createApp } from "../server/src/index.js";
import { seedDatabase } from "../server/src/seed.js";

let readyAppPromise: Promise<Express> | null = null;

function getApp(): Promise<Express> {
  if (!readyAppPromise) {
    readyAppPromise = (async () => {
      const cfg = loadConfig();
      const db = await openDatabase({ databaseUrl: cfg.databaseUrl, dbPath: cfg.dbPath });
      await initSchema(db);
      await seedDatabase(db, cfg.seedPath);
      return createApp(cfg, db);
    })();
  }
  return readyAppPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getApp();
  return app(req, res);
}
