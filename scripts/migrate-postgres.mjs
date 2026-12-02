import { Pool } from "pg";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { initializeSchema } from "../db/schema.mjs";

// Match local Next configuration while letting hosting environment values win.
for (const file of [".env.local", ".env"]) if (existsSync(file)) loadEnvFile(file);

export async function migrate() {
  if (!process.env.DATABASE_URL) {
    console.log("DATABASE_URL is not configured. Only the browser demo and guided review are available.");
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000, statement_timeout: 30000 });
  try {
    const client = await pool.connect();
    try { await initializeSchema(client); }
    finally { client.release(); }
    console.log("Finch PostgreSQL schema is ready.");
  } catch {
    throw new Error("Finch could not initialize PostgreSQL. Check the database connection and permissions.");
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await migrate();
