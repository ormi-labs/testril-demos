import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { csp } from "./security.mjs";

const defaultTestrilUrl = "https://api.testril.si/mcp";
const publicDir = new URL("../public/", import.meta.url);
const files = {
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/build/app.js": ["build/app.js", "text/javascript"],
  "/source.zip": ["source.zip", "application/zip"],
  "/assets/favicon.svg": ["assets/favicon.svg", "image/svg+xml"],
  "/assets/wordmark.svg": ["assets/wordmark.svg", "image/svg+xml"],
};
const relayedRequestHeaders = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];
const relayedAnswerHeaders = ["content-type", "mcp-session-id"];

async function relay(request, response, testrilUrl) {
  const headers = {};
  for (const name of relayedRequestHeaders)
    if (request.headers[name]) headers[name] = request.headers[name];
  const hasBody = request.method === "POST";
  const answer = await fetch(testrilUrl, {
    method: request.method,
    headers,
    ...(hasBody && { body: Readable.toWeb(request), duplex: "half" }),
  });
  const answerHeaders = {};
  for (const name of relayedAnswerHeaders)
    if (answer.headers.has(name))
      answerHeaders[name] = answer.headers.get(name);
  response.writeHead(answer.status, answerHeaders);
  if (answer.body) Readable.fromWeb(answer.body).pipe(response);
  else response.end();
}

export function createApp({
  testrilUrl = process.env.TESTRIL_MCP_URL ?? defaultTestrilUrl,
} = {}) {
  return createServer(async (request, response) => {
    if (!/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")) {
      response.writeHead(403);
      return response.end("Use 127.0.0.1.");
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Security-Policy", csp);
    const { pathname } = new URL(request.url, "http://127.0.0.1");
    try {
      if (pathname === "/mcp")
        return await relay(request, response, testrilUrl);
      if (request.method !== "GET") {
        response.writeHead(405);
        return response.end();
      }
      const [file, type] = files[pathname] ?? [];
      if (!file) {
        response.writeHead(404);
        return response.end();
      }
      const body = await readFile(new URL(file, publicDir));
      response.writeHead(200, { "Content-Type": type });
      response.end(body);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 502);
      response.end();
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT ?? 4180);
  const server = createApp();
  server.listen(port, "127.0.0.1", () =>
    console.info(`http://127.0.0.1:${port}`),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
}
