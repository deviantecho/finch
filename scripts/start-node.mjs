import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { migrate } from "./migrate-postgres.mjs";

await migrate();
process.env.HOSTNAME = "0.0.0.0";
process.env.PORT ||= "10000";
const server = existsSync(resolve(".next/standalone/server.js")) ? resolve(".next/standalone/server.js") : resolve("server.js");
await import(pathToFileURL(server).href);
