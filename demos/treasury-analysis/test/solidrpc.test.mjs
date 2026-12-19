import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { sha256, stringToHex } from "viem";
import { canonical, solidRpcTransport } from "../src/solidrpc.mjs";
import { peers, env } from "./solidrpc-mock.mjs";

const wallet = "0x" + "22".repeat(20);

function client(peer, settings = env(), chainId = 84532, options = {}) {
  const warnings = [];
  const transport = solidRpcTransport(settings, chainId, {
    fetchFn: peer.fetchFn,
    warn: (message) => warnings.push(JSON.parse(message)),
    ...options,
  })({});
  return { transport, warnings };
}

test("SolidRPC x402 answers reads and broadcasts with verified payment signatures, without the proxy", async () => {
  const peer = peers({
    paid: {
      eth_chainId: "0x14a34",
      eth_getBalance: "0x10",
      eth_sendRawTransaction: "0xhash",
      eth_call: "0x01",
    },
  });
  const { transport, warnings } = client(peer);
  assert.equal(await transport.request({ method: "eth_chainId" }), "0x14a34");
  assert.equal(
    await transport.request({
      method: "eth_getBalance",
      params: [wallet, "latest"],
    }),
    "0x10",
  );
  assert.equal(
    await transport.request({
      method: "eth_sendRawTransaction",
      params: ["0x02f8"],
    }),
    "0xhash",
  );
  assert.equal(
    await transport.request({
      method: "eth_call",
      params: [{ to: wallet, data: "0x" }, "latest"],
    }),
    "0x01",
  );
  assert.deepEqual(peer.log.proxy, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    peer.log.payments.map((p) => [p.method, p.amount]),
    [
      ["eth_chainId", "3"],
      ["eth_getBalance", "3"],
      ["eth_sendRawTransaction", "5"],
      ["eth_call", "40"],
    ],
  );
  assert.ok(
    peer.log.payments.every(
      (p) =>
        p.signerOk && p.voucherOk && p.ceiling === "1000" && p.version === 2,
    ),
  );
  // Only methods without a self price ask SolidRPC for a quote.
  assert.deepEqual(peer.log.quotes, ["eth_sendRawTransaction"]);
});

for (const [name, paid, reason] of [
  [
    "a SolidRPC outage",
    { eth_getBalance: { status: 503, body: {} } },
    "SolidRPC did not deliver the paid result",
  ],
  [
    "a SolidRPC transport failure",
    { eth_getBalance: new TypeError("fetch failed") },
    "SolidRPC transport failed",
  ],
  [
    "an unfunded SolidRPC channel",
    {
      eth_getBalance: {
        status: 402,
        body: { code: "channel_funding_required" },
      },
    },
    "SolidRPC channel funding required",
  ],
])
  test(`${name} falls back to the RPC proxy with one warning`, async () => {
    const peer = peers({ paid, proxy: { eth_getBalance: "0x99" } });
    const { transport, warnings } = client(peer);
    assert.equal(
      await transport.request({
        method: "eth_getBalance",
        params: [wallet, "latest"],
      }),
      "0x99",
    );
    assert.deepEqual(peer.log.proxy, ["eth_getBalance"]);
    assert.deepEqual(warnings, [
      {
        warning: "SolidRPC fell back to rpc",
        chainId: 84532,
        method: "eth_getBalance",
        reason,
      },
    ]);
  });

for (const status of [400, 403, 409, 429, 503])
  test(`HTTP ${status} falls back once, shares a cooldown across clients, and then recovers`, async (t) => {
    const method = "eth_getBalance";
    const paid = { [method]: { status, body: {} } };
    const peer = peers({ paid, proxy: { [method]: "0x99" } });
    const first = client(peer);
    const second = client(peer);
    const request = { method, params: [wallet, "latest"] };
    const now = Date.now();
    const clock = t.mock.method(Date, "now", () => now);

    assert.equal(await first.transport.request(request), "0x99");
    assert.equal(peer.log.payments.length, 1);
    assert.match(
      first.warnings[0].reason,
      status >= 500 ? /paid result/ : new RegExp(`HTTP ${status}`),
    );

    clock.mock.mockImplementation(() => now + 29_999);
    assert.equal(await second.transport.request(request), "0x99");
    assert.equal(peer.log.payments.length, 1);
    assert.deepEqual(second.warnings, first.warnings);

    paid[method] = "0x10";
    clock.mock.mockImplementation(() => now + 30_000);
    assert.equal(await second.transport.request(request), "0x10");
    assert.equal(await first.transport.request(request), "0x10");
    assert.equal(peer.log.payments.length, 3);
    assert.deepEqual(peer.log.proxy, [method, method]);
  });

for (const [name, expected] of [
  ["capabilities refusal", "SolidRPC refused capabilities"],
  ["channel mismatch", "channel does not match live capabilities"],
  ["invalid quote", "invalid RPC quote"],
])
  test(`${name} falls back without signing`, async () => {
    const method =
      name === "invalid quote" ? "eth_sendRawTransaction" : "eth_chainId";
    const base = peers({ proxy: { [method]: "0x99" } });
    const peer = {
      fetchFn: async (input, init) => {
        if (input.endsWith("/capabilities") && name === "capabilities refusal")
          return new Response(null, { status: 403 });
        const response = await base.fetchFn(input, init);
        if (response.status !== 402) return response;
        const quote = await response.json();
        quote.accepts[0].payTo = wallet;
        return Response.json(quote, { status: 402 });
      },
    };
    const settings =
      name === "channel mismatch"
        ? env({ SOLIDRPC_CHANNEL_ID: "0x" + "ff".repeat(32) })
        : env();
    const { transport, warnings } = client(peer, settings);
    assert.equal(
      await transport.request({
        method,
        params: method === "eth_chainId" ? [] : ["0x02f8"],
      }),
      "0x99",
    );
    assert.deepEqual(base.log.payments, []);
    assert.deepEqual(base.log.proxy, [method]);
    assert.equal(warnings[0].reason, expected);
    assert.equal(warnings[0].warning, "SolidRPC fell back to rpc");
  });

test("an exhausted spend cap falls back to the RPC proxy without paying", async () => {
  const peer = peers({
    paid: { eth_getBalance: "0x10" },
    proxy: { eth_getBalance: "0x99" },
  });
  const { transport, warnings } = client(
    peer,
    env({ SOLIDRPC_SPEND_CAP_ATOMS: "2" }),
  );
  assert.equal(
    await transport.request({
      method: "eth_getBalance",
      params: [wallet, "latest"],
    }),
    "0x99",
  );
  assert.deepEqual(peer.log.payments, []);
  assert.equal(warnings[0].reason, "spend cap exhausted");
});

test("a completed chain error from SolidRPC is returned, not sent to the proxy", async () => {
  const peer = peers({
    paid: {
      eth_call: {
        rpcError: { code: 3, message: "execution reverted" },
      },
    },
    proxy: { eth_call: "0x99" },
  });
  const { transport, warnings } = client(peer);
  await assert.rejects(
    transport.request({
      method: "eth_call",
      params: [{ to: wallet, data: "0x" }, "latest"],
    }),
    /execution reverted/,
  );
  assert.deepEqual(peer.log.proxy, []);
  assert.deepEqual(warnings, []);
});

test("SolidRPC configuration is required, and public endpoints are refused", () => {
  for (const name of [
    "SOLIDRPC_ORIGIN",
    "SOLIDRPC_PAYER_PRIVATE_KEY",
    "SOLIDRPC_CHANNEL_ID",
    "SOLIDRPC_CHANNEL_SALT",
    "SOLIDRPC_SPEND_CAP_ATOMS",
    "RPC_PROXY_BASE_SEPOLIA_URL",
  ])
    assert.throws(
      () => solidRpcTransport(env({ [name]: "" }), 84532),
      new RegExp(`${name} is required`),
    );
  for (const url of [
    "https://sepolia.base.org",
    "https://base-sepolia-rpc.publicnode.com",
    "https://rpc.solidrpc.io/public/evm/84532",
  ])
    assert.throws(
      () => solidRpcTransport(env({ RPC_PROXY_BASE_SEPOLIA_URL: url }), 84532),
      /must not use a public RPC endpoint/,
    );
  assert.throws(
    () =>
      solidRpcTransport(env({ SOLIDRPC_ORIGIN: "https://example.com" }), 84532),
    /must be the SolidRPC origin/,
  );
});

async function localPeer(t, handle) {
  const server = createServer(handle);
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

for (const stage of ["capabilities", "quote", "paid POST", "receipt", "proxy"])
  test(
    `a stalled ${stage} hits the request deadline`,
    { timeout: 5000 },
    async (t) => {
      const method =
        stage === "quote" ? "eth_sendRawTransaction" : "eth_chainId";
      const signatures = [];
      const receipts = [];
      let stalled = 0;
      const peer = peers();
      const origin = await localPeer(t, async (request, response) => {
        const path = request.url;
        if (path === "/proxy") {
          if (stage === "proxy") {
            stalled++;
            return;
          }
          response.end(JSON.stringify({ result: "0x14a34" }));
          return;
        }
        if (path.endsWith("/capabilities")) {
          if (stage === "capabilities") {
            stalled++;
            return;
          }
          if (stage === "proxy") {
            response.writeHead(503).end();
            return;
          }
        }
        const header = request.headers["payment-signature"];
        if (path.endsWith("/receipts/mock")) {
          receipts.push(header);
          stalled++;
          return;
        }
        if (header) {
          signatures.push(header);
          if (stage === "paid POST") {
            // Flush headers and part of a body, then leave the connection open.
            response.writeHead(200, { "content-type": "application/json" });
            response.write("{");
            stalled++;
            return;
          }
          response.writeHead(202).end(
            JSON.stringify({
              status: "COMPLETED",
              charged: true,
              receiptId: "mock",
              receiptUrl: `${origin}/x402/batch/receipts/mock`,
            }),
          );
          return;
        }
        if (stage === "quote" && request.method === "POST") {
          stalled++;
          return;
        }
        const reply = await peer.fetchFn(origin + path);
        response.writeHead(reply.status).end(await reply.text());
      });
      const { transport, warnings } = client(
        { fetchFn: fetch },
        env({
          SOLIDRPC_ORIGIN: origin,
          RPC_PROXY_BASE_SEPOLIA_URL: `${origin}/proxy`,
          ...(stage === "paid POST" ? { SOLIDRPC_SPEND_CAP_ATOMS: "3" } : {}),
        }),
        84532,
        { timeoutMs: 250 },
      );
      const params = stage === "quote" ? ["0x02f8"] : undefined;
      const result = transport.request({ method, params });
      if (stage === "proxy") {
        await assert.rejects(
          result,
          (error) => error.cause?.name === "TimeoutError",
        );
      } else {
        assert.equal(await result, "0x14a34");
      }
      assert.equal(stalled, stage === "receipt" ? 2 : 1);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].warning, "SolidRPC fell back to rpc");
      assert.equal(warnings[0].method, method);
      assert.equal(
        signatures.length,
        stage === "receipt" || stage === "paid POST" ? 1 : 0,
      );
      if (stage === "receipt")
        assert.deepEqual(receipts, [signatures[0], signatures[0]]);
      if (stage === "paid POST") {
        const later = Date.now() + 31_000;
        t.mock.method(Date, "now", () => later);
        assert.equal(await transport.request({ method }), "0x14a34");
        assert.equal(warnings[1].reason, "spend cap exhausted");
        assert.equal(signatures.length, 1);
      }
    },
  );

// ---------------------------------------------------------------- pre-flight
for (const [method, params] of [
  ["eth_getTransactionCount", [wallet, "pending"]],
  ["eth_getBalance", [wallet, "pending"]],
  ["eth_getBlockByNumber", ["pending", false]],
  ["eth_call", [{ to: wallet, data: "0x" }, "pending"]],
  ["eth_getCode", [wallet, { blockNumber: "pending" }]],
  ["eth_getStorageAt", [wallet, "0x0", "pending"]],
])
  test(
    method + " at the pending block tag goes to SolidRPC first",
    async () => {
      const peer = peers({
        paid: { [method]: "0x2a" },
        proxy: { [method]: "0x99" },
      });
      const { transport, warnings } = client(peer);
      assert.equal(await transport.request({ method, params }), "0x2a");
      assert.deepEqual(peer.log.solid, ["capabilities", method]);
      assert.deepEqual(peer.log.payments[0].params, params);
      assert.deepEqual(peer.log.proxy, []);
      assert.deepEqual(warnings, []);
    },
  );

test("a pending read falls back to the RPC proxy with one warning when SolidRPC fails", async () => {
  const peer = peers({
    paid: { eth_getTransactionCount: { status: 503, body: {} } },
    proxy: { eth_getTransactionCount: "0x7" },
  });
  const { transport, warnings } = client(peer);
  assert.equal(
    await transport.request({
      method: "eth_getTransactionCount",
      params: [wallet, "pending"],
    }),
    "0x7",
  );
  assert.deepEqual(peer.log.solid, ["capabilities", "eth_getTransactionCount"]);
  assert.deepEqual(peer.log.proxy, ["eth_getTransactionCount"]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].warning, "SolidRPC fell back to rpc");
});

test("calls the capabilities do not list still go to SolidRPC first", async () => {
  const caps = structuredClone(capsJson);
  for (const network of caps.networks)
    network.methods = network.methods.filter((m) => m !== "eth_getCode");
  const peer = peers({
    capsOverride: caps,
    paid: { eth_getCode: "0xef01" },
    proxy: { eth_getCode: "0x99" },
  });
  const { transport, warnings } = client(peer);
  assert.equal(
    await transport.request({ method: "eth_getCode", params: [wallet] }),
    "0xef01",
  );
  assert.deepEqual(peer.log.proxy, []);
  assert.deepEqual(warnings, []);
});

test("a chain absent from capabilities still goes to SolidRPC first", async () => {
  const caps = structuredClone(capsJson);
  caps.networks = caps.networks.filter((network) => network.chainId !== 84532);
  const method = "eth_chainId";
  const peer = peers({ capsOverride: caps, paid: { [method]: "0x14a34" } });
  const { transport, warnings } = client(peer);
  assert.equal(await transport.request({ method }), "0x14a34");
  assert.deepEqual(peer.log.solid, ["capabilities", method]);
  assert.deepEqual(peer.log.proxy, []);
  assert.deepEqual(warnings, []);
});

for (const method of ["eth_call", "eth_estimateGas"])
  test(`${method} forwards gas above the advertised limit`, async () => {
    const network = capsJson.networks.find(({ chainId }) => chainId === 84532);
    const limit =
      method === "eth_call" ? network.ethCallGas.max : capsJson.limits.gas;
    const params = [{ to: wallet, gas: `0x${(limit + 1).toString(16)}` }];
    const peer = peers({ paid: { [method]: "0x5208" } });
    const { transport, warnings } = client(peer);
    assert.equal(await transport.request({ method, params }), "0x5208");
    assert.deepEqual(peer.log.payments[0].params, params);
    assert.deepEqual(peer.log.proxy, []);
    assert.deepEqual(warnings, []);
  });

// ---------------------------------------------------------------- price corrections
const capsJson = (
  await import("./solidrpc-capabilities.json", { with: { type: "json" } })
).default;

// A price_mismatch reply as SolidRPC sends it live: a fresh quote for the same
// request, expiring about 180.1 s ahead.
function correction(body, error, { ttlMs = 180_110, amount = "9" } = {}) {
  const accepted = {
    ...structuredClone(capsJson.selfPricing.acceptedTemplate),
    amount,
  };
  delete accepted.extra.solidrpcPricing;
  accepted.extra.solidrpcQuote = "q2.corrected";
  return {
    status: 402,
    body: {
      x402Version: 2,
      resource: {
        url: "https://rpc.solidrpc.io/x402/batch/evm/84532",
        mimeType: "application/json",
      },
      accepts: [accepted],
      quote: {
        amountUnits: amount,
        items: [{ method: body.method, amount }],
        requestHash: sha256(
          stringToHex(canonical({ chainId: 84532, body })),
        ).slice(2),
        expiresAt: new Date(Date.now() + ttlMs).toISOString(),
      },
      ...error,
    },
  };
}

for (const [name, error] of [
  ["plain-string error", { error: "price_mismatch" }],
  ["error code", { code: "price_mismatch" }],
  ["nested error code", { error: { code: "price_mismatch" } }],
])
  test(
    "SolidRPC " + name + ' "price_mismatch" is retried at the corrected price',
    async () => {
      let calls = 0;
      const peer = peers({
        paid: {
          eth_estimateGas: (body) =>
            ++calls === 1 ? correction(body, error) : "0x5208",
        },
        proxy: { eth_estimateGas: "0x99" },
      });
      const { transport, warnings } = client(peer);
      assert.equal(
        await transport.request({
          method: "eth_estimateGas",
          params: [{ from: wallet, to: wallet, value: "0x0" }],
        }),
        "0x5208",
      );
      assert.equal(calls, 2);
      assert.deepEqual(
        peer.log.payments.map((p) => p.amount),
        ["3", "9"],
      );
      assert.deepEqual(peer.log.proxy, []);
      assert.deepEqual(warnings, []);
    },
  );

test("a SolidRPC quote expiring 180.1 s ahead is accepted", async () => {
  const peer = peers({
    quoteTtlMs: 180_110,
    paid: { eth_sendRawTransaction: "0xhash" },
    proxy: { eth_sendRawTransaction: "0x99" },
  });
  const { transport, warnings } = client(peer);
  assert.equal(
    await transport.request({
      method: "eth_sendRawTransaction",
      params: ["0x02f8"],
    }),
    "0xhash",
  );
  assert.deepEqual(peer.log.quotes, ["eth_sendRawTransaction"]);
  assert.deepEqual(peer.log.proxy, []);
  assert.deepEqual(warnings, []);
});

test("a quote expiring far beyond SolidRPC's 180 s is refused and falls back to the proxy", async () => {
  const peer = peers({
    quoteTtlMs: 600_000,
    paid: { eth_sendRawTransaction: "0xhash" },
    proxy: { eth_sendRawTransaction: "0x99" },
  });
  const { transport, warnings } = client(peer);
  assert.equal(
    await transport.request({
      method: "eth_sendRawTransaction",
      params: ["0x02f8"],
    }),
    "0x99",
  );
  assert.deepEqual(peer.log.payments, []);
  assert.deepEqual(peer.log.proxy, ["eth_sendRawTransaction"]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].warning, "SolidRPC fell back to rpc");
  assert.equal(warnings[0].reason, "invalid RPC quote");
});
