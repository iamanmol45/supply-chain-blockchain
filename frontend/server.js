const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const frontendRoot = __dirname;
const backendHost = "127.0.0.1";
const backendPort = 3000;
const port = Number(process.env.FRONTEND_PORT || 5500);
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("FRONTEND_PORT must be an integer between 1 and 65535");
}

function proxyApiRequest(request, response) {
  const upstream = http.request({
    hostname: backendHost,
    port: backendPort,
    method: request.method,
    path: request.url,
    headers: {
      ...request.headers,
      host: `${backendHost}:${backendPort}`,
    },
  }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode || 502, upstreamResponse.headers);
    upstreamResponse.pipe(response);
  });

  upstream.on("error", (error) => {
    console.error("Frontend API proxy failed:", error.message);
    if (!response.headersSent) {
      response.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({
        error: "BACKEND_UNAVAILABLE",
        message: "The backend API is unavailable",
      }));
    } else {
      response.destroy(error);
    }
  });

  request.pipe(upstream);
}

function serveStaticFile(request, response, pathname) {
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400);
    response.end("Invalid URL");
    return;
  }

  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.slice(1);
  const filePath = path.resolve(frontendRoot, relativePath);
  if (filePath !== frontendRoot && !filePath.startsWith(`${frontendRoot}${path.sep}`)) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Length": stats.size,
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on("error", (error) => {
      console.error("Frontend file read failed:", error.message);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
    stream.pipe(response);
  });
}

const server = http.createServer((request, response) => {
  let pathname;
  try {
    pathname = new URL(request.url, "http://localhost").pathname;
  } catch {
    response.writeHead(400);
    response.end("Invalid URL");
    return;
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    proxyApiRequest(request, response);
    return;
  }

  serveStaticFile(request, response, pathname);
});

server.on("error", (error) => {
  console.error(`Frontend server failed: ${error.message}`);
  process.exitCode = 1;
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Supply chain frontend listening on 0.0.0.0:${port}; API proxy to ${backendHost}:${backendPort}`);
});
