import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Database-backed routes initialize their schema on demand. A sleeping or
// unreachable database must never prevent the web server from binding.
process.env.HOSTNAME = process.env.FINCH_LOCAL_ONLY === "1" ? "127.0.0.1" : "0.0.0.0";
process.env.PORT ||= "10000";
const server = existsSync(resolve(".next/standalone/server.js")) ? resolve(".next/standalone/server.js") : resolve("server.js");
await import(pathToFileURL(server).href);
