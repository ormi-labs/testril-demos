import { encodeAbiParameters, hashTypedData, keccak256 } from "viem";
import { failure } from "./errors.mjs";

export const network = "eip155:8453";
export const asset = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const payTo = "0x4559A18661B816F05220C053A551172eD3015e52";
export const escrow = "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003";
export const collector = "0x4020806089470a89826cB9fB1f4059150b550004";
export const chargeCap = 650000n;
export const depositAtoms = 650000n;

const address = (value) =>
  typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value);
const bytes32 = (value) =>
  typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const signature = (value) =>
  typeof value === "string" && /^0x[0-9a-f]{130}$/i.test(value);
export const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();

const validWithdrawDelay = (seconds) =>
  Number.isSafeInteger(seconds) && seconds > 0 && seconds < 2 ** 40;

function terms(valid, field) {
  if (!valid) throw failure("INVALID_PAYMENT_TERMS", { field });
}
function within(valid) {
  if (!valid) throw failure("LIMIT_EXCEEDED");
}
function atoms(value) {
  terms(typeof value === "string" && /^\d{1,39}$/.test(value), "amount");
  return BigInt(value);
}

export function validateOffer(offer, quotedAmount) {
  terms(offer?.scheme === "batch-settlement", "scheme");
  terms(offer.network === network, "network");
  terms(same(offer.asset, asset), "asset");
  terms(same(offer.payTo, payTo), "payTo");
  const extra = offer.extra;
  terms(
    address(extra?.receiverAuthorizer) &&
      !same(extra.receiverAuthorizer, "0x" + "0".repeat(40)) &&
      validWithdrawDelay(extra.withdrawDelay),
    "channel",
  );
  terms(
    ["USD Coin", "USDC"].includes(extra.name) && extra.version === "2",
    "asset",
  );
  terms(
    offer.maxTimeoutSeconds === undefined ||
      (Number.isSafeInteger(offer.maxTimeoutSeconds) &&
        offer.maxTimeoutSeconds > 0 &&
        offer.maxTimeoutSeconds <= 3600),
    "amount",
  );
  const amount = atoms(offer.amount);
  terms(
    amount > 0n &&
      (quotedAmount === undefined || amount === atoms(quotedAmount)),
    "amount",
  );
  within(
    amount <= chargeCap && atoms(extra.minDeposit ?? "10000") <= depositAtoms,
  );
  return amount;
}

export const batchDomain = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: 8453,
  verifyingContract: escrow,
};
const channelTypes = {
  ChannelConfig: [
    { name: "payer", type: "address" },
    { name: "payerAuthorizer", type: "address" },
    { name: "receiver", type: "address" },
    { name: "receiverAuthorizer", type: "address" },
    { name: "token", type: "address" },
    { name: "withdrawDelay", type: "uint40" },
    { name: "salt", type: "bytes32" },
  ],
};
export const voucherTypes = {
  Voucher: [
    { name: "channelId", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
  ],
};
const authorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const channelId = (message) =>
  hashTypedData({
    domain: batchDomain,
    types: channelTypes,
    primaryType: "ChannelConfig",
    message,
  });

// A fresh channel starts at zero. Cumulative vouchers enforce the service cap,
// and one ERC-3009 nonce per channel bounds deposits even if a request is replayed.
export function validatePayment(payment) {
  terms(
    payment?.x402Version === 2 && payment.scheme === "batch-settlement",
    "scheme",
  );
  const amount = validateOffer(payment.accepted);
  const {
    channelConfig: config,
    voucher,
    deposit,
    type,
  } = payment.payload ?? {};
  terms(
    address(config?.payer) &&
      address(config.payerAuthorizer) &&
      same(config.receiver, payTo) &&
      same(
        config.receiverAuthorizer,
        payment.accepted.extra.receiverAuthorizer,
      ) &&
      same(config.token, asset) &&
      config.withdrawDelay === payment.accepted.extra.withdrawDelay &&
      bytes32(config.salt),
    "channel",
  );
  terms(
    same(voucher?.channelId, channelId(config)) && signature(voucher.signature),
    "channel",
  );
  const maximum = atoms(voucher.maxClaimableAmount);
  terms(maximum >= amount, "amount");
  within(maximum <= chargeCap);
  if (type === "voucher") {
    terms(deposit === undefined, "channel");
    return;
  }
  terms(type === "deposit", "scheme");
  terms(
    deposit?.authorization && Object.keys(deposit.authorization).length === 1,
    "channel",
  );
  const authorization = deposit.authorization.erc3009Authorization;
  terms(
    same(authorization?.from, config.payer) &&
      same(authorization?.to, collector) &&
      same(authorization?.salt, config.salt) &&
      signature(authorization?.signature),
    "channel",
  );
  within(
    atoms(deposit.amount) === depositAtoms &&
      atoms(authorization.value) === depositAtoms,
  );
  terms(
    maximum === amount &&
      authorization.validAfter === "0" &&
      atoms(authorization.validBefore) > 0n,
    "amount",
  );
}

export function paymentSession({ wallet, authorizer, salt, saveIntent }) {
  let spent = 0n;
  let previousChannel;
  return {
    async pay(quote, operation, submit) {
      terms(quote?.x402Version === 2, "scheme");
      const accepted = quote.accepts?.find(
        (offer) => offer?.scheme === "batch-settlement",
      );
      const amount = validateOffer(
        accepted,
        quote.amount === undefined ? undefined : (quote.amount?.atoms ?? null),
      );
      const maximum = spent + amount;
      within(maximum <= chargeCap);
      const config = {
        payer: wallet.address,
        payerAuthorizer: authorizer.address,
        receiver: payTo,
        receiverAuthorizer: accepted.extra.receiverAuthorizer,
        token: asset,
        withdrawDelay: accepted.extra.withdrawDelay,
        salt,
      };
      const id = channelId(config);
      terms(!previousChannel || same(previousChannel, id), "channel");
      const voucher = { channelId: id, maxClaimableAmount: maximum.toString() };
      const intent = {
        operation,
        channelId: id,
        payer: wallet.address,
        charge: accepted.amount,
        maximum: voucher.maxClaimableAmount,
        deposit: spent ? "0" : depositAtoms.toString(),
        submittedAt: new Date().toISOString(),
      };
      const payload = {
        type: spent ? "voucher" : "deposit",
        channelConfig: config,
        voucher,
      };
      voucher.signature = await authorizer.signTypedData({
        domain: batchDomain,
        types: voucherTypes,
        primaryType: "Voucher",
        message: voucher,
      });
      if (!spent) {
        const nonce = keccak256(
          encodeAbiParameters(
            [{ type: "bytes32" }, { type: "bytes32" }],
            [id, salt],
          ),
        );
        const authorization = {
          from: wallet.address,
          to: collector,
          value: depositAtoms.toString(),
          validAfter: "0",
          validBefore: String(
            Math.floor(Date.now() / 1000) +
              Math.min(120, accepted.maxTimeoutSeconds ?? 120),
          ),
        };
        const signed = await wallet.signTypedData({
          domain: {
            name: accepted.extra.name,
            version: "2",
            chainId: 8453,
            verifyingContract: asset,
          },
          types: authorizationTypes,
          primaryType: "ReceiveWithAuthorization",
          message: { ...authorization, nonce },
        });
        payload.deposit = {
          amount: depositAtoms.toString(),
          authorization: {
            erc3009Authorization: { ...authorization, salt, signature: signed },
          },
        };
      }
      const payment = {
        x402Version: 2,
        scheme: "batch-settlement",
        accepted,
        payload,
      };
      validatePayment(payment);
      await saveIntent(intent);
      try {
        const { answer, receipt } = await submit(payment);
        if (
          operation === "materialize" &&
          answer?.x402Version === 2 &&
          answer.error === "materialize_holes_taken" &&
          !receipt
        ) {
          await saveIntent(null, { ...intent, status: "refused" });
          return answer;
        }
        if (
          !answer ||
          receipt?.success !== true ||
          receipt.network !== network ||
          !same(receipt.payer, wallet.address) ||
          answer?.x402Version !== undefined ||
          (receipt.extra?.chargedAmount !== undefined &&
            atoms(receipt.extra.chargedAmount) !== amount) ||
          (receipt.extra?.channelState?.chargedCumulativeAmount !== undefined &&
            atoms(receipt.extra.channelState.chargedCumulativeAmount) !==
              maximum)
        )
          throw failure("PAYMENT_UNCERTAIN", {
            provider: "testril",
            operation,
          });
        await saveIntent(null, {
          ...intent,
          status: "confirmed",
          ...(bytes32(receipt.transaction) && {
            transaction: receipt.transaction,
          }),
        });
        previousChannel = id;
        spent = maximum;
        return {
          ...answer,
          receipt: { state: "paid", amount: { atoms: amount.toString() } },
        };
      } catch {
        throw failure("PAYMENT_UNCERTAIN", { provider: "testril", operation });
      }
    },
  };
}
