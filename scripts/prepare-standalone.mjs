import { cp, mkdir, access, readFile, writeFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

const destination = resolve(".next/standalone");
await access(resolve(destination, "server.js"));
await mkdir(resolve(destination, ".next"), { recursive: true });
await cp(".next/static", resolve(destination, ".next/static"), { recursive: true });
await cp("public", resolve(destination, "public"), { recursive: true });

// Pin the fallback to the build's anonymous, prerendered loading page. No
// authenticated responses or runtime HTML are ever copied into this cache.
const shell = await readFile(".next/server/app/index.html", "utf8");
const build = (await readFile(".next/BUILD_ID", "utf8")).trim();
const assets = new Set(["/favicon.svg?v=3"]);
for (const match of shell.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) assets.add(match[1]);
for (const font of await readdir(".next/static/media")) {
  if (font.endsWith(".woff2")) assets.add("/_next/static/media/" + font);
}
if (![...assets].some(path => path.endsWith(".js")) || !shell.includes('class="loading-screen"')) {
  throw new Error("The Finch offline shell needs a static loading page and scripts.");
}
const worker = await readFile("scripts/demo-worker.js", "utf8");
const manifest = JSON.stringify({ build, shell, assets: [...assets] });
await writeFile(resolve(destination, "public/finch-worker.js"), worker.replace("/* manifest */ null", () => manifest));
await cp("db", resolve(destination, "db"), { recursive: true });
await mkdir(resolve(destination, "scripts"), { recursive: true });
for (const file of ["start-node.mjs", "migrate-postgres.mjs"]) await cp(`scripts/${file}`, resolve(destination, "scripts", file));
console.log("Standalone assets and PostgreSQL startup scripts prepared.");
