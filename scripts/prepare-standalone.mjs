import { cp, mkdir, access } from "node:fs/promises";
import { resolve } from "node:path";

const destination = resolve(".next/standalone");
await access(resolve(destination, "server.js"));
await mkdir(resolve(destination, ".next"), { recursive: true });
await cp(".next/static", resolve(destination, ".next/static"), { recursive: true });
await cp("public", resolve(destination, "public"), { recursive: true });
await cp("db", resolve(destination, "db"), { recursive: true });
await mkdir(resolve(destination, "scripts"), { recursive: true });
for (const file of ["start-node.mjs", "migrate-postgres.mjs"]) await cp(`scripts/${file}`, resolve(destination, "scripts", file));
console.log("Standalone assets and PostgreSQL startup scripts prepared.");
