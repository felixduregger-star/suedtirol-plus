import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import newsHandler from "./api/news.js";
import articleHandler from "./api/article.js";
import reportHandler from "./api/report.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(Object.assign(new Error("Anfrage ist zu groß."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve(undefined);
      const raw = Buffer.concat(chunks).toString("utf8");
      if ((req.headers["content-type"] || "").includes("application/json")) {
        try { return resolve(JSON.parse(raw)); }
        catch { return reject(Object.assign(new Error("Ungültiges JSON."), { statusCode: 400 })); }
      }
      resolve(raw);
    });
    req.on("error", reject);
  });
}

function createApiResponse(res) {
  return {
    setHeader(name, value) { res.setHeader(name, value); return this; },
    status(code) { res.statusCode = code; return this; },
    json(value) {
      if (res.writableEnded) return;
      if (!res.hasHeader("Content-Type")) res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(value));
      return this;
    }
  };
}

async function serveApi(req, res, pathname) {
  const handlers = {
    "/api/news": newsHandler,
    "/api/article": articleHandler,
    "/api/report": reportHandler
  };
  const handler = handlers[pathname];
  if (!handler) return false;

  try {
    if (req.method !== "GET" && req.method !== "POST" && req.method !== "OPTIONS") {
      res.writeHead(405, { "Allow": "GET, POST, OPTIONS", "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Methode nicht erlaubt." }));
      return true;
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
      res.end();
      return true;
    }
    req.body = req.method === "POST" ? await readBody(req) : undefined;
    await handler(req, createApiResponse(res));
    if (!res.writableEnded) {
      res.writeHead(204);
      res.end();
    }
  } catch (error) {
    console.error("API request failed:", error);
    if (!res.headersSent) {
      res.writeHead(error.statusCode || 500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: error.statusCode === 413 ? "Anfrage ist zu groß." : "Interner Serverfehler." }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
  return true;
}

function serveStatic(req, res, pathname) {
  let requested = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  if (requested.includes("\\0")) {
    res.writeHead(400); res.end("Bad request"); return;
  }
  const filePath = path.resolve(ROOT, "." + requested);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403); res.end("Forbidden"); return;
  }
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Nicht gefunden");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": path.basename(filePath) === "index.html" ? "no-cache" : "public, max-age=3600"
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try { pathname = new URL(req.url, "http://localhost").pathname; }
  catch { res.writeHead(400); res.end("Bad request"); return; }

  if (pathname.startsWith("/api/")) {
    const handled = await serveApi(req, res, pathname);
    if (handled) return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Allow": "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }
  serveStatic(req, res, pathname);
});

server.requestTimeout = 120_000;
server.headersTimeout = 130_000;
server.keepAliveTimeout = 5_000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`SÜDTIROL+ läuft auf Port ${PORT}`);
});
