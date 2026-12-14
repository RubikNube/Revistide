import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname, resolve } from "node:path";
import { buildOfflineWorker } from "./build-pwa.mjs";
const root = await mkdtemp(join(tmpdir(), "revistide-pwa-"));
const directories = new Map(),
  updates = new Map();
for (const base of ["/", "/Revistide/"]) {
  const directory = join(root, base === "/" ? "root" : "subpath");
  execFileSync(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "build", "--outDir", directory],
    { env: { ...process.env, VITE_BASE_PATH: base }, stdio: "inherit" },
  );
  await buildOfflineWorker(directory);
  directories.set(base, directory);
}
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};
createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "POST" && url.pathname === "/__pwa_update") {
    const base = url.searchParams.get("base");
    updates.set(base, (updates.get(base) || 0) + 1);
    response.writeHead(204).end();
    return;
  }
  try {
    const base = url.pathname.startsWith("/Revistide/") ? "/Revistide/" : "/";
    const directory = directories.get(base);
    const path =
      decodeURIComponent(url.pathname.slice(base.length)) || "index.html";
    const file = resolve(directory, path);
    if (!file.startsWith(`${directory}/`)) throw Error("Invalid path");
    let content = await readFile(file);
    if (path === "sw.js" && updates.has(base))
      content = Buffer.from(
        content
          .toString()
          .replace(
            /const VERSION = "([a-f0-9]+)";/,
            `const VERSION = "$1-update-${updates.get(base)}";`,
          ),
      );
    response.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(content);
  } catch {
    response.writeHead(404).end();
  }
}).listen(5175, "127.0.0.1");
