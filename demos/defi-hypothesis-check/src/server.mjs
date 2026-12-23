import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const assets = new Map([
  ["/", ["public/index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["public/app.js", "text/javascript; charset=utf-8"]],
  ["/alt-costs.js", ["public/alt-costs.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["public/style.css", "text/css; charset=utf-8"]],
  ["/assets/favicon.svg", ["public/assets/favicon.svg", "image/svg+xml"]],
  ["/assets/wordmark.svg", ["public/assets/wordmark.svg", "image/svg+xml"]],
  [
    "/defi-hypothesis-check.zip",
    [
      "public/defi-hypothesis-check.zip",
      "application/zip",
      "defi-hypothesis-check.zip",
    ],
  ],
  [
    "/recordings/historical-run.json",
    [
      "recordings/historical-run.json",
      "application/json",
      "defi-hypothesis-check-run.json",
    ],
  ],
]);

const port = Number(process.env.PORT ?? 4180);
const server = createServer(async (request, response) => {
  if (!/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")) {
    response.writeHead(403);
    return response.end("Use 127.0.0.1.");
  }
  const asset = assets.get(request.url.split("?")[0]);
  if (!asset || !["GET", "HEAD"].includes(request.method)) {
    response.writeHead(404);
    return response.end();
  }
  const [path, type, filename] = asset;
  try {
    const body = await readFile(new URL("../" + path, import.meta.url));
    response.writeHead(200, {
      "Content-Type": type,
      "Content-Length": body.length,
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      ...(filename && {
        "Content-Disposition": `attachment; filename="${filename}"`,
      }),
    });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500);
    response.end();
  }
});

server.listen(port, "127.0.0.1", () =>
  console.info(`http://127.0.0.1:${port}`),
);
