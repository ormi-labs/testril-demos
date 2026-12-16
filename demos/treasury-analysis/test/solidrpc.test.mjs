import test from "node:test";
import assert from "node:assert/strict";
import { solidRpcTransport } from "../src/solidrpc.mjs";
import { peers, env } from "./solidrpc-mock.mjs";

const wallet = "0x" + "22".repeat(20);

function client(peer, settings = env(), chainId = 84532) {
  const warnings = [];
  const transport = solidRpcTransport(settings, chainId, {
    fetchFn: peer.fetchFn,
    warn: (message) => warnings.push(JSON.parse(message)),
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
