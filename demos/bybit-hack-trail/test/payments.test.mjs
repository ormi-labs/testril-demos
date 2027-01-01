import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { createApi } from "../src/api.mjs";
import { describeFailure } from "../src/errors.mjs";
import { asset, network, payTo, paymentSession } from "../src/payments.mjs";
import { runKey, visitorWallet } from "./visitor.mjs";

const offer = {
  scheme: "batch-settlement",
  network,
  asset,
  payTo,
  amount: "325001",
  extra: {
    name: "USDC",
    version: "2",
    withdrawDelay: 172800,
    receiverAuthorizer: payTo,
  },
};
const quote = (accepted) => ({ x402Version: 2, accepts: [accepted] });
function fixture() {
  const wallet = visitorWallet();
  const intents = [];
  const session = paymentSession({
    wallet,
    authorizer: privateKeyToAccount(runKey),
    salt: `0x${"01".repeat(32)}`,
    saveIntent: (pending, settled) => intents.push({ pending, settled }),
  });
  return { wallet, session, intents };
}
for (const [field, value, code] of [
  ["amount", "650001", "LIMIT_EXCEEDED"],
  ["network", "eip155:1", "INVALID_PAYMENT_TERMS"],
  ["asset", "wrong", "INVALID_PAYMENT_TERMS"],
  ["payTo", "wrong", "INVALID_PAYMENT_TERMS"],
  ["extra", { ...offer.extra, minDeposit: "650001" }, "LIMIT_EXCEEDED"],
  [
    "extra",
    { ...offer.extra, receiverAuthorizer: "wrong" },
    "INVALID_PAYMENT_TERMS",
  ],
  ["extra", { ...offer.extra, withdrawDelay: 0 }, "INVALID_PAYMENT_TERMS"],
  ["extra", { ...offer.extra, withdrawDelay: 1.5 }, "INVALID_PAYMENT_TERMS"],
  [
    "extra",
    { ...offer.extra, withdrawDelay: 2 ** 40 },
    "INVALID_PAYMENT_TERMS",
  ],
  [
    "extra",
    { ...offer.extra, withdrawDelay: "172800" },
    "INVALID_PAYMENT_TERMS",
  ],
]) {
  test(`an invalid ${field} offer does not sign or submit`, async () => {
    const { wallet, session, intents } = fixture();
    await assert.rejects(
      session.pay(quote({ ...offer, [field]: value }), "read", assert.fail),
      (error) => describeFailure(error)?.code === code,
    );
    assert.deepEqual(wallet.signed, []);
    assert.deepEqual(intents, []);
  });
}

test("a new channel opens with the withdraw delay the quote states", async () => {
  for (const withdrawDelay of [900, 172800]) {
    const { session } = fixture();
    let submitted;
    await session.pay(
      quote({ ...offer, extra: { ...offer.extra, withdrawDelay } }),
      "read",
      async (payment) => {
        submitted = payment;
        return {
          answer: { outcome: "success" },
          receipt: {
            success: true,
            network,
            payer: payment.payload.channelConfig.payer,
          },
        };
      },
    );
    assert.equal(submitted.payload.channelConfig.withdrawDelay, withdrawDelay);
  }
});

test("the cumulative cap blocks a second payment and intent precedes forwarding", async () => {
  const { wallet, session, intents } = fixture();
  await session.pay(quote(offer), "read", async () => {
    assert.equal(intents[0].pending.charge, "325001");
    return {
      answer: { outcome: "success" },
      receipt: { success: true, network, payer: wallet.address },
    };
  });
  await assert.rejects(
    session.pay(quote(offer), "read", assert.fail),
    (error) => describeFailure(error)?.code === "LIMIT_EXCEEDED",
  );
  assert.equal(intents.length, 2);
  assert.equal(intents[1].settled.status, "confirmed");
  assert.equal(wallet.signed.length, 1);
});

test("the Request/Response relay enforces the caps and receiver independently", async () => {
  const { wallet, session } = fixture();
  let sent = 0;
  const api = createApi({
    fetcher: async () => {
      sent++;
      return new Response("stream");
    },
  });
  const forward = (payment) =>
    api(
      new Request("https://test.example/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "tools/call",
          params: { name: "read", _meta: { "x402/payment": payment } },
        }),
      }),
    );
  await session.pay(quote(offer), "read", async (payment) => {
    for (const change of [
      (p) => {
        p.accepted.amount = "650001";
      },
      (p) => {
        p.payload.voucher.maxClaimableAmount = "650001";
      },
      (p) => {
        p.payload.deposit.amount = "650001";
      },
      (p) => {
        p.payload.deposit.authorization.erc3009Authorization.value = "650001";
      },
      (p) => {
        p.payload.deposit.authorization.erc3009Authorization.salt = `0x${"02".repeat(32)}`;
      },
      (p) => {
        p.payload.channelConfig.receiver = wallet.address;
      },
    ]) {
      const modified = structuredClone(payment);
      change(modified);
      assert.equal((await forward(modified)).status, 400);
    }
    assert.equal(sent, 0);
    assert.equal(await (await forward(payment)).text(), "stream");
    return {
      answer: { outcome: "success" },
      receipt: { success: true, network, payer: wallet.address },
    };
  });
  assert.equal(sent, 1);
});

test("the relay refuses upstream redirects without forwarding a second request", async () => {
  let calls = 0;
  const relay = createApi({
    fetcher: async (_url, options) => {
      calls++;
      assert.equal(options.redirect, "manual");
      return new Response(null, {
        status: 307,
        headers: { location: "https://other.test/mcp" },
      });
    },
  });
  const response = await relay(new Request("https://test.example/mcp"));
  assert.equal(response.status, 502);
  assert.equal(response.headers.get("location"), null);
  assert.equal(calls, 1);
});
