#!/usr/bin/env node
// pages-demo: tiny static server for apps/web/out, like GitHub Pages under a project path:
// http://127.0.0.1:<PAGES_PORT>/<base>/... -> out/... (folder -> index.html, "/x" -> 301 "/x/",
// anything else -> 404 with out/404.html). Only node:http, for the local check and
// tests/pages/pages-demo.spec.ts. Env: PAGES_PORT (3478), PAGES_BASE_PATH (/ai-council), PAGES_DIR (out).
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(webDir, process.env.PAGES_DIR ?? "out");
const base = process.env.PAGES_BASE_PATH ?? "/ai-council";
const port = Number(process.env.PAGES_PORT ?? 3478);
const host = process.env.PAGES_HOST ?? "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function send(res, status, file, method) {
  res.writeHead(status, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  if (method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

function notFound(req, res) {
  console.log(`404 ${req.method} ${req.url}`);
  const page = path.join(root, "404.html");
  if (existsSync(page)) return send(res, 404, page, req.method);
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`);
  if (url.pathname === "/__pages/health") return res.end("ok");

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return notFound(req, res);
  }
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return notFound(req, res);

  const relative = pathname.slice(base.length) || "/";
  const file = path.resolve(root, `.${relative}`);
  if (file !== root && !file.startsWith(root + path.sep)) return notFound(req, res);

  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!pathname.endsWith("/")) {
      res.writeHead(301, { Location: `${pathname}/${url.search}` });
      return res.end();
    }
    const index = path.join(file, "index.html");
    return existsSync(index) ? send(res, 200, index, req.method) : notFound(req, res);
  }
  if (existsSync(file)) return send(res, 200, file, req.method);
  return notFound(req, res);
});

server.listen(port, host, () => {
  console.log(`serve-pages: http://${host}:${port}${base}/ -> ${root}`);
});
