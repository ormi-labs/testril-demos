import { describeFailure, failure } from "./errors.mjs";
import { validatePayment } from "./payments.mjs";
import { WALLET_RUN_ENABLED } from "./release.mjs";
import { csp } from "./security.mjs";

const assets = new Map([
  ["/index.html", "text/html"],
  ["/style.css", "text/css"],
  ["/build/app.js", "text/javascript"],
  ["/source.zip", "application/zip"],
  ["/assets/favicon.svg", "image/svg+xml"],
  ["/assets/wordmark.svg", "image/svg+xml"],
  ["/recordings/historical-run.json", "application/json"],
]);
const requestHeaders = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];
const responseHeaders = ["content-type", "mcp-session-id"];
const methods = [
  "initialize",
  "notifications/initialized",
  "notifications/cancelled",
  "ping",
  "tools/call",
];

function selectHeaders(headers, names) {
  return new Headers(
    names
      .filter((name) => headers.has(name))
      .map((name) => [name, headers.get(name)]),
  );
}

async function validatedBody(request) {
  const reader = request.body?.getReader();
  let body = "";
  let size = 0;
  const decoder = new TextDecoder();
  let input;
  try {
    if (!reader) throw failure("INVALID_REQUEST");
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) {
        await reader.cancel();
        throw failure("INVALID_REQUEST");
      }
      body += decoder.decode(value, { stream: true });
    }
    input = JSON.parse(body + decoder.decode());
  } catch {
    throw failure("INVALID_REQUEST");
  }
  if (input?.jsonrpc !== "2.0" || !methods.includes(input.method))
    throw failure("INVALID_REQUEST");
  if (input.method === "tools/call") {
    const tool = input.params?.name;
    if (!["bind", "inspect", "read"].includes(tool))
      throw failure("INVALID_REQUEST");
    const meta = input.params._meta;
    if (meta && Object.hasOwn(meta, "x402/payment")) {
      if (tool !== "read") throw failure("INVALID_REQUEST");
      validatePayment(meta["x402/payment"]);
    }
  }
  return JSON.stringify(input);
}

export function createApi({
  base = "",
  walletRunEnabled = WALLET_RUN_ENABLED,
  assetResponse,
  testrilUrl = "https://api.testril.si/mcp",
  fetcher = fetch,
  admit = () => true,
  onError = (error) => {
    const code = describeFailure(error)?.code;
    return Response.json(
      { code: code ?? "PROVIDER_UNAVAILABLE" },
      { status: code ? 400 : 502 },
    );
  },
}) {
  return async (request) => {
    const url = new URL(request.url);
    const headers = new Headers({
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
    let response;
    const path = url.pathname.slice(base.length);
    if (base && url.pathname === base)
      return Response.redirect(url.origin + base + "/", 308);
    if (path === "/mcp" && url.pathname === base + path) {
      const origin = request.headers.get("origin");
      if (!walletRunEnabled)
        response = new Response("Available once dynamic pricing is live.", {
          status: 503,
        });
      else if (
        (origin !== null && origin !== url.origin) ||
        request.headers.get("sec-fetch-site") === "cross-site"
      )
        response = new Response("Use the demo on its configured hostname.", {
          status: 403,
        });
      else if (!["POST", "GET", "DELETE"].includes(request.method))
        response = new Response(null, { status: 405 });
      else if (!(await admit(request)))
        response = new Response("Rate limit reached.", { status: 429 });
      else {
        try {
          const body =
            request.method === "POST"
              ? await validatedBody(request)
              : undefined;
          const upstream = await fetcher(testrilUrl, {
            method: request.method,
            headers: selectHeaders(request.headers, requestHeaders),
            body,
            redirect: "manual",
            signal: request.signal,
          });
          if (upstream.status >= 300 && upstream.status < 400) {
            await upstream.body?.cancel();
            throw new Error("Testril relay received a redirect.");
          }
          response = new Response(upstream.body, {
            status: upstream.status,
            headers: selectHeaders(upstream.headers, responseHeaders),
          });
        } catch (error) {
          response = onError(error);
        }
      }
    } else {
      const file = path === "/" ? "/index.html" : path;
      const type = assets.get(file);
      response =
        url.pathname === base + path &&
        type &&
        ["GET", "HEAD"].includes(request.method)
          ? await assetResponse(base + file, request)
          : new Response("Not found", { status: 404 });
      if (response.ok && type) headers.set("Content-Type", type);
      if (response.ok && file === "/source.zip")
        headers.set(
          "Content-Disposition",
          'attachment; filename="squeeze-null-result-source.zip"',
        );
    }
    for (const [name, value] of response.headers)
      if (!headers.has(name)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  };
}
