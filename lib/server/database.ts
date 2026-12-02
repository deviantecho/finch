import { Pool, type QueryResultRow } from "pg";
import { initializeSchema } from "../../db/schema.mjs";
import { HttpError } from "./http";

type Runtime = { pool?: Pool; initialized?: Promise<void> };
const globalDatabase = globalThis as typeof globalThis & { __finchDatabase?: Runtime };
const runtime = globalDatabase.__finchDatabase ??= {};

export function storageConfigured(): boolean { return Boolean(process.env.DATABASE_URL); }

function pool(): Pool {
  if (!storageConfigured()) throw new HttpError(503, "Personal workspaces are not configured yet. You can still explore the demo.");
  if (!runtime.pool) {
    runtime.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 4,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
    });
    // Prevent an idle connection failure from crashing the process. Never log credentials.
    runtime.pool.on("error", () => console.error("A Finch database connection was interrupted."));
  }
  return runtime.pool;
}

export async function ensureDatabase(): Promise<void> {
  const database = pool();
  runtime.initialized ??= (async () => {
    const client = await database.connect();
    try { await initializeSchema(client); }
    finally { client.release(); }
  })().catch(() => {
    runtime.initialized = undefined;
    throw new HttpError(503, "Your workspace is temporarily unavailable. Please try again later.");
  });
  await runtime.initialized;
}

export async function query<T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []) {
  await ensureDatabase();
  return pool().query<T>(sql, values);
}
