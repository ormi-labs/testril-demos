import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { solidRpcTransport } from "../src/solidrpc.mjs";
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
    },
  );
