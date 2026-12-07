import test from "node:test";
import assert from "node:assert/strict";
import { safeReceipt, confirmedReceipt } from "../src/providers.mjs";

const payer = "0x1111111111111111111111111111111111111111";
const transaction =
  "0x2222222222222222222222222222222222222222222222222222222222222222";

test("safeReceipt keeps only authenticated payment fields", () => {
  assert.equal(safeReceipt(null), null);
  assert.equal(safeReceipt("ok"), null);
  const receipt = safeReceipt({
    success: true,
    network: "eip155:8453",
    payer,
    transaction,
    extra: { chargedAmount: "1000", note: "ignore" },
    secret: "do-not-forward",
  });
  assert.deepEqual(receipt, {
    success: true,
    network: "eip155:8453",
    payer,
    transaction,
    chargedAmount: "1000",
  });
  assert.equal("secret" in receipt, false);
});

test("safeReceipt drops malformed network, payer, transaction, and amount fields", () => {
  const receipt = safeReceipt({
    success: "true",
    network: "eip155:1",
    payer: "1111111111111111111111111111111111111111",
    transaction: "0x22",
    extra: { chargedAmount: "10.5" },
  });
  assert.deepEqual(receipt, {
    success: false,
    network: null,
    payer: null,
    transaction: null,
    chargedAmount: null,
  });
});

test("confirmedReceipt accepts a matching Base payment and rejects mixed-up receipts", () => {
  const valid = {
    success: true,
    network: "eip155:8453",
    payer,
    transaction,
    chargedAmount: "1000",
  };
  assert.equal(confirmedReceipt(valid, "1000", payer), true);
  assert.equal(
    confirmedReceipt({ ...valid, payer: payer.toUpperCase() }, "1000", payer),
    true,
  );
  assert.equal(
    confirmedReceipt({ ...valid, chargedAmount: null }, "1000", payer),
    true,
  );
  assert.equal(
    confirmedReceipt({ ...valid, success: false }, "1000", payer),
    false,
  );
  assert.equal(
    confirmedReceipt({ ...valid, network: "eip155:1" }, "1000", payer),
    false,
  );
  assert.equal(
    confirmedReceipt(
      { ...valid, payer: "0x3333333333333333333333333333333333333333" },
      "1000",
      payer,
    ),
    false,
  );
  assert.equal(confirmedReceipt(valid, "999", payer), false);
});
