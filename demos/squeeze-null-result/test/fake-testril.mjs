import { createServer } from "node:http";
import { recoverTypedDataAddress } from "viem";

const network = "eip155:8453";
const readRate = 20;

// x402 batch-settlement voucher domain, as Testril's escrow verifies it.
const voucherDomain = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: 8453,
  verifyingContract: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003",
};
const voucherTypes = {
  Voucher: [
    { name: "channelId", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
  ],
};

const blocksIn = ({ from_block, to_block }) => to_block - from_block;
const rangeOf = ({ from_block, to_block }) => ({ from_block, to_block });

function quote(amount, tool) {
  return {
    x402Version: 2,
    error: "payment_required",
    resource: { url: `mcp://tool/${tool}`, mimeType: "application/json" },
    accepts: [
      {
        scheme: "batch-settlement",
        network,
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        amount: String(amount),
        payTo: "0x4559A18661B816F05220C053A551172eD3015e52",
        maxTimeoutSeconds: 3600,
        extra: {
          name: "USDC",
          version: "2",
          minDeposit: "10000",
          receiverAuthorizer: "0x91b0959aee451c0001a05dc0bf5bfdc9f60f086b",
          withdrawDelay: 3600,
        },
      },
    ],
  };
}

export function fakeTestril({
  rows = () => [],
  indexed = [],
  readAmount = readRate,
  maxReadBlocks = Infinity,
  inventory = (bind) =>
    indexed.includes(bind.function_slug)
      ? [{ from_block: 0, to_block: 30_000_000 }]
      : [],
  readRefusal = () => undefined,
  readBounds = (window) => window,
} = {}) {
  const bound = new Map();
  const calls = [];
  const charges = [];
  const payments = [];
  const channels = new Map();

  async function pay(payment, amount) {
    const { type, channelConfig, voucher, deposit } = payment.payload;
    const signer = await recoverTypedDataAddress({
      domain: voucherDomain,
      types: voucherTypes,
      primaryType: "Voucher",
      message: {
        channelId: voucher.channelId,
        maxClaimableAmount: BigInt(voucher.maxClaimableAmount),
      },
      signature: voucher.signature,
    });
    if (signer !== channelConfig.payerAuthorizer)
      throw new Error(
        "The fake rejected a voucher not signed for its channel.",
      );
    const channel = channels.get(voucher.channelId) ?? {
      balance: 0n,
      charged: 0n,
    };
    if (type === "deposit") channel.balance += BigInt(deposit.amount);
    if (BigInt(voucher.maxClaimableAmount) !== channel.charged + BigInt(amount))
      throw new Error("The fake rejected a voucher off the charged total.");
    if (channel.charged + BigInt(amount) > channel.balance)
      throw new Error("The fake rejected a voucher above the balance.");
    channel.charged += BigInt(amount);
    channels.set(voucher.channelId, channel);
    payments.push({ type, payer: channelConfig.payer, signer });
    return {
      success: true,
      network,
      payer: channelConfig.payer.toLowerCase(),
      transaction: "",
      extra: {
        chargedAmount: String(amount),
        channelState: { chargedCumulativeAmount: String(channel.charged) },
      },
    };
  }

  async function answer(tool, args, payment) {
    calls.push({ tool, args, paid: Boolean(payment) });
    if (tool === "bind") {
      const id = `sha256:${args.function_slug}:${JSON.stringify(args.params)}`;
      bound.set(id, args);
      return { outcome: "success", bound_function_id: id };
    }
    const id = args.bound_function_id;
    const bind = bound.get(id);
    if (tool === "inspect" && args.subject === "bound_function")
      return { bound_function_id: id, materialized: inventory(bind) };
    if (tool !== "read") return { outcome: "error", kind: "invalid_params" };
    const window = rangeOf(args);
    const refusal = readRefusal(bind, window, Boolean(payment));
    if (refusal) return refusal;
    if (tool === "read" && blocksIn(window) > maxReadBlocks) {
      return {
        outcome: "error",
        kind: "invalid_params",
        message: `invalid request: end the window at \`to_block\` ${window.from_block + maxReadBlocks}`,
      };
    }
    const amount = readAmount;
    if (!payment) return quote(amount, tool);
    const settled = await pay(payment, amount);
    charges.push({ tool, amount });
    const receipt = {
      state: "paid",
      amount: { atoms: String(amount), currency: "usage_credits" },
    };
    return {
      outcome: "success",
      values: rows(bind, window),
      ...readBounds(window),
      receipt,
      settled,
    };
  }

  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    if (!text) {
      response.writeHead(405);
      return response.end();
    }
    const input = JSON.parse(text);
    if (input.id === undefined) {
      response.writeHead(202);
      return response.end();
    }
    let result;
    if (input.method === "initialize")
      result = {
        protocolVersion: input.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake-testril", version: "1" },
      };
    else {
      const { name, arguments: args, _meta } = input.params;
      const { settled, ...value } = await answer(
        name,
        args,
        _meta?.["x402/payment"],
      );
      result = {
        isError: value.x402Version !== undefined,
        structuredContent: value,
        content: [{ type: "text", text: JSON.stringify(value) }],
        ...(settled && { _meta: { "x402/payment-response": settled } }),
      };
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: input.id, result }));
  });

  return {
    calls,
    charges,
    payments,
    async listen() {
      await new Promise((done) => server.listen(0, "127.0.0.1", done));
      return `http://127.0.0.1:${server.address().port}/mcp`;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
