import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createApi } from "./api.mjs";

export function createApp({
  testrilUrl = process.env.TESTRIL_MCP_URL,
  walletRunEnabled,
} = {}) {
  const api = createApi({
    testrilUrl,
    walletRunEnabled,
    async assetResponse(path, request) {
      const directory = path.startsWith("/recordings/") ? "../" : "../public/";
      try {
        const body = await readFile(
          new URL(directory + path.slice(1), import.meta.url),
        );
        return new Response(request.method === "HEAD" ? null : body);
      } catch (error) {
        return new Response(null, {
          status: error.code === "ENOENT" ? 404 : 500,
        });
      }
    },
  });
  return createServer(async (request, response) => {
    if (!/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")) {
      response.writeHead(403);
      return response.end("Use 127.0.0.1.");
    }
    const abort = new AbortController();
    response.on("close", () => abort.abort());
    try {
      const url = new URL(request.url, `http://${request.headers.host}`);
      if (url.host !== request.headers.host) {
        response.writeHead(403);
        return response.end();
      }
      const result = await api(
        new Request(url, {
          method: request.method,
          headers: request.headers,
          signal: abort.signal,
          ...(request.method === "POST" && {
            body: Readable.toWeb(request),
            duplex: "half",
          }),
        }),
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) await pipeline(Readable.fromWeb(result.body), response);
      else response.end();
    } catch {
      if (!response.headersSent) response.writeHead(502);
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
