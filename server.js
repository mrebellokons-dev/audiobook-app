const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".css": "text/css; charset=utf-8"
};

function fetchHttps(url, headers = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0", ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        resolve(fetchHttps(nextUrl, headers, redirects - 1));
        return;
      }
      resolve(res);
    });
    req.on("error", reject);
  });
}

function serveStatic(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const extra = filePath.endsWith("sw.js") ? { "Cache-Control": "no-cache" } : {};
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", ...extra });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === "/api/ping") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end('{"ok":true}');
    return;
  }

  // Proxy de streaming do Google Drive com suporte a Range (iOS/Android/Windows)
  const driveMatch = pathname.match(/^\/api\/drive\/([a-zA-Z0-9_-]+)$/);
  if (driveMatch) {
    const fileId = driveMatch[1];
    const target = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
    const fwdHeaders = {};
    if (req.headers.range) fwdHeaders.Range = req.headers.range;
    try {
      const upstream = await fetchHttps(target, fwdHeaders);
      const forcedType = urlObj.searchParams.get("type") === "pdf" ? "application/pdf" : null;
      const outHeaders = {
        "Content-Type": forcedType || upstream.headers["content-type"] || "application/octet-stream",
        "Content-Disposition": "inline",
        "Accept-Ranges": upstream.headers["accept-ranges"] || "bytes",
        "Cache-Control": "public, max-age=3600"
      };
      if (upstream.headers["content-length"]) outHeaders["Content-Length"] = upstream.headers["content-length"];
      if (upstream.headers["content-range"]) outHeaders["Content-Range"] = upstream.headers["content-range"];
      res.writeHead(upstream.statusCode || 200, outHeaders);
      upstream.pipe(res);
    } catch (e) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Drive fetch failed" }));
    }
    return;
  }

  // Lista arquivos de uma pasta pública do Google Drive automaticamente
  const folderMatch = pathname.match(/^\/api\/folder\/([a-zA-Z0-9_-]+)$/);
  if (folderMatch) {
    const folderId = folderMatch[1];
    try {
      const upstream = await fetchHttps(`https://drive.google.com/embeddedfolderview?id=${folderId}#list`);
      const chunks = [];
      for await (const chunk of upstream) chunks.push(chunk);
      const html = Buffer.concat(chunks).toString("utf8");
      const regex = /id="entry-([a-zA-Z0-9_-]+)"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/g;
      const entries = [];
      let m;
      while ((m = regex.exec(html)) !== null) {
        entries.push({ id: m[1], name: m[2].trim() });
      }
      const cover = entries.find(e => /^capa\.(png|jpe?g|webp)$/i.test(e.name)) || entries.find(e => /\.(png|jpe?g|webp)$/i.test(e.name));
      const pdf = entries.find(e => /^livro\.pdf$/i.test(e.name)) || entries.find(e => /\.pdf$/i.test(e.name));
      const tracks = entries
        .filter(e => /\.(mp3|m4a|m4b|ogg|wav|aac)$/i.test(e.name))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }))
        .map((e, i) => ({
          title: `Capítulo ${String(i + 1).padStart(2, "0")} — ${e.name.replace(/\.[^.]+$/, "")}`,
          url: `/api/drive/${e.id}`,
          meta: "Google Drive"
        }));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ coverUrl: cover ? `/api/drive/${cover.id}` : "", pdfUrl: pdf ? `/api/drive/${pdf.id}?type=pdf` : "", tracks }));
    } catch (e) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Folder fetch failed" }));
    }
    return;
  }

  // Arquivos estáticos
  let rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const safePath = path.normalize(path.join(ROOT, rel));
  if (!safePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  serveStatic(res, safePath);
});

server.listen(PORT, () => {
  console.log(`Audiobook server running on port ${PORT}`);
});
