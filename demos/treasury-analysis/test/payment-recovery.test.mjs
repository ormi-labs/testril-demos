import test from "node:test";
import assert from "node:assert/strict";
import { acceptedQuote, signBatchPayment } from "../src/batch-payment.mjs";
import { describeFailure } from "../src/errors.mjs";
import { lookupPayment } from "../src/payment-recovery.mjs";
import { testConfig } from "./live-peer.mjs";

async function channelWithDelay(config, withdrawDelay) {
  const accepted = acceptedQuote(
    {
      accepts: [
        {
          scheme: "batch-settlement",
          network: "eip155:84532",
          asset: config.token.address,
          amount: "120",
          payTo: config.wallets[0].address,
          extra: {
            receiverAuthorizer: config.wallets[1].address,
            withdrawDelay,
            name: "USDC",
            version: "2",
          },
        },
      ],
    },
    config,
  );
  const { payload } = await signBatchPayment(accepted, [], config, "100000");
  return {
    accepted,
    channel: {
      network: "eip155:84532",
      channelConfig: payload.payload.channelConfig,
      channelId: payload.payload.voucher.channelId,
      balance: "100000",
      chargedCumulativeAmount: "120",
      closed: false,
    },
  };
}

function recoveryFixture(config, channels, accepted) {
  const entry = {
    id: "quote-1",
    verb: "read",
    args: { bound_function_id: "f", from_block: 1, to_block: 2 },
    paymentIdentifier: "payment-1",
    chargeRaw: "120",
    ...(accepted && { accepted }),
  };
  const payments = [];
  const mcp = {
    async call(name, args, payment) {
      if (name === "inspect") return { outcome: "success", channels };
      payments.push(payment);
      return {
        outcome: "success",
        bound_function_id: "f",
        from_block: 1,
        to_block: 2,
        values: [],
        paymentResponse: {
          success: true,
          network: "eip155:84532",
          payer: config.payer.address,
          chargedAmount: "120",
        },
      };
    },
  };
  return { entry, mcp, payments };
}

test("recovery proves the channel with the journaled payment's withdraw delay, not an older one", async () => {
  const { config } = testConfig();
  const old = await channelWithDelay(config, 3600);
  const current = await channelWithDelay(config, 172800);
  const { entry, mcp, payments } = recoveryFixture(
    config,
    [old.channel, current.channel],
    current.accepted,
  );
  await lookupPayment(config, mcp, entry);
  assert.equal(payments[0].payload.channelConfig.withdrawDelay, 172800);
  assert.equal(
    payments[0].payload.voucher.channelId,
    current.channel.channelId,
  );
});

test("recovery without a recorded quote refuses to choose between channels with different delays", async () => {
  const { config } = testConfig();
  const old = await channelWithDelay(config, 3600);
  const current = await channelWithDelay(config, 172800);
  const { entry, mcp, payments } = recoveryFixture(config, [
    old.channel,
    current.channel,
  ]);
  await assert.rejects(
    lookupPayment(config, mcp, entry),
    (error) =>
      describeFailure(error)?.code === "PAYMENT_RECONCILIATION_REQUIRED",
  );
  assert.deepEqual(payments, []);
});
