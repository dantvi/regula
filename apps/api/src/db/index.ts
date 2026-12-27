import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { loadConfig } from "@regula/config";
import { logger } from "../logger";
import * as schema from "./schema";

let pool: Pool | null = null;
let db: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (!db) {
    const config = loadConfig();
    pool = new Pool({ connectionString: config.databaseUrl });
    // Without a listener, a database restart would crash the process
    pool.on("error", (error) => {
      logger.error("Idle database connection failed", { error });
    });
    db = drizzle({ client: pool, schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  const current = pool;
  pool = null;
  db = null;
  await current?.end();
}

export async function checkDbConnection(): Promise<boolean> {
  try {
    if (!pool) getDb();
    await pool!.query("SELECT 1");
    return true;
  } catch (error) {
    logger.warn("Database health check failed", { error });
    return false;
  }
}
