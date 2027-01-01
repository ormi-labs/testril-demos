import { solidRpcTestEnv } from "./solidrpc-mock.mjs";
import { recoverTypedDataAddress } from "viem";
import { batchDomain, voucherTypes } from "../src/batch-payment.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { liveConfig, sameAddress } from "../src/live-config.mjs";
import { connectMcp } from "../src/mcp.mjs";
import { createLiveDemo } from "../src/live-demo.mjs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import balanceParams from "./fixtures/erc20-token-balance-params.json" with { type: "json" };
import transferEdgesParams from "./fixtures/erc20-transfer-edges-params.json" with { type: "json" };

const validateBalanceParams = new AjvJsonSchemaValidator().getValidator(
  balanceParams,
);
const validateTransferEdgesParams = new AjvJsonSchemaValidator().getValidator(
  transferEdgesParams,
);

// Public throwaway keys, used only by the local HTTP peer.
export function testConfig() {
  const env = {
    TESTRIL_CHARGE_CAP_USDC: "0.1",
    TESTRIL_ESCROW_CAP_USDC: "0.1",
    ...solidRpcTestEnv(),
  };
  for (const [i, key, address] of [
    [1, "TREASURY_PRIVATE_KEY", "TREASURY_ADDRESS"],
    [2, "COUNTERPARTY_A_PRIVATE_KEY", "COUNTERPARTY_A_ADDRESS"],
    [3, "COUNTERPARTY_B_PRIVATE_KEY", "COUNTERPARTY_B_ADDRESS"],
    [4, "TESTRIL_PAYER_PRIVATE_KEY", "TESTRIL_PAYER_ADDRESS"],
  ]) {
    env[key] = `0x${String(i).padStart(64, "0")}`;
    env[address] = privateKeyToAccount(env[key]).address;
  }
  return { env, config: liveConfig(env) };
}

export async function livePeer(t, options = {}) {
  const { config, env } = testConfig();
  const calls = [];
  const functions = new Map();
  const quotes = new Map();
  const covered = new Set();
  const pendingRanges = new Set();
  const channels = [];
  const records = new Map();
  const settled = new Map();
  let lostSettlement = false;
  let block = 100;
  let prepares = 0;
  let uncertain = false;
  let missReceipt = false;
  let headLag = options.headLagAfterTransfer ?? 0;
  const balances = {
    treasury: "20000000",
    a: "500000",
    b: "0",
    ...options.balances,
  };
  const snapshots = new Map();
  const address = (id) => config.wallets.find((w) => w.id === id).address;
  async function captureSnapshot(at = block) {
    if (!snapshots.has(at)) snapshots.set(at, { ...balances });
    return {
      block: at,
      blockHash: `0x${String(at).padStart(64, "0")}`,
      timestamp: new Date(at * 1000).toISOString(),
      balances: { ...snapshots.get(at) },
    };
  }
  const chain = {
    async prepare(from, to, amountRaw) {
      if (BigInt(amountRaw) > BigInt(balances[from]))
        throw new Error("RPC gas estimation: insufficient USDC balance.");
      prepares++;
      return {
        hash: `0x${String(prepares + 1000).padStart(64, "0")}`,
        serialized: "0xfake",
        from,
        to,
        amountRaw,
      };
    },
    async broadcast(pending) {
      if (records.has(pending.hash)) return;
      balances[pending.from] = (
        BigInt(balances[pending.from]) - BigInt(pending.amountRaw)
      ).toString();
      balances[pending.to] = (
        BigInt(balances[pending.to]) + BigInt(pending.amountRaw)
      ).toString();
      block++;
      const snapshot = await captureSnapshot();
      records.set(pending.hash, {
        ...pending,
        ...snapshot,
        id: pending.hash,
        transactionHash: pending.hash,
        logIndex: 7,
      });
    },
    async confirm(pending) {
      if (missReceipt) {
        missReceipt = false;
        throw new Error(
          "The transfer is pending. Refresh before sending again.",
        );
      }
      const record = { ...records.get(pending.hash) };
      delete record.serialized;
      delete record.balances;
      return record;
    },
  };
  async function tool(name, args, payment) {
    calls.push({ name, args, payment });
    await options.beforeTool?.(name, args, payment);
    if (name === "bind") {
      if (options.bindingResponse) return options.bindingResponse(args);
      const validator =
        args.function_slug === "erc20.token_balance"
          ? validateBalanceParams
          : args.function_slug === "erc20.transfer_edges"
            ? validateTransferEdgesParams
            : undefined;
      if (
        options.refuseBinding === args.function_slug ||
        !validator?.(args.params).valid
      )
        return { outcome: "error", kind: "invalid_params" };
      const id = JSON.stringify([args.function_slug, args.params]);
      functions.set(id, args);
      return { outcome: "success", bound_function_id: id };
    }
    if (name === "inspect") {
      if (args.subject === "chain") {
        await captureSnapshot();
        return {
          outcome: "success",
          subject: "chain",
          chain_id: 84532,
          head: options.unavailableHead
            ? null
            : {
                block: block > 100 && headLag-- > 0 ? block - 1 : block,
                time: new Date().toISOString(),
              },
        };
      }

      if (args.subject === "channels") return { outcome: "success", channels };
      if (args.subject === "job") return { outcome: "success", state: "done" };
    }
    if (name === "provenance")
      return {
        outcome: "success",
        computation: { kind: "function", id: "test", version: 1 },
        sources: [],
      };
    if (name === "materialize" || name === "read") {
      if (payment) {
        if (
          !/^[a-zA-Z0-9_-]{16,128}$/.test(
            payment.extensions?.["payment-identifier"]?.info?.id ?? "",
          )
        )
          throw new Error("Invalid payment identifier");
        if (payment.payload?.voucher?.maxClaimableAmount === "0") {
          const voucher = payment.payload.voucher;
          const signer = await recoverTypedDataAddress({
            domain: batchDomain,
            types: voucherTypes,
            primaryType: "Voucher",
            message: { channelId: voucher.channelId, maxClaimableAmount: 0n },
            signature: voucher.signature,
          });
          if (
            !sameAddress(signer, config.payer.address) ||
            payment.payload.deposit
          )
            throw new Error(
              "Recovery proof must authenticate without spending",
            );
          const old = settled.get(
            payment.extensions["payment-identifier"].info.id,
          );
          if (
            !old ||
            old.verb !== name ||
            JSON.stringify(old.args) !== JSON.stringify(args) ||
            old.amount !== payment.accepted.amount
          )
            return { outcome: "error", kind: "payment_recovery_pending" };
          const result = {
            outcome: "success",
            result: "receipt",
            quote_id: old.id,
            amount: { atoms: old.amount },
            receipt: {
              quote_id: old.id,
              amount: { atoms: old.amount },
              state: "paid",
            },
            paymentResponse: old.paymentResponse,
          };
          return options.reconciliationResponse
            ? options.reconciliationResponse(result, {
                verb: name,
                args,
                payment,
              })
            : result;
        }
        if (uncertain) {
          uncertain = false;
          throw new Error("uncertain settlement");
        }
        const quote = [...quotes.values()].find(
          (q) =>
            q.verb === name &&
            JSON.stringify(q.args) === JSON.stringify(args) &&
            !q.paid,
        );
        if (!quote || payment.accepted.amount !== quote.amount)
          throw new Error("No matching payment challenge");
        const payload = payment.payload;
        if (payload.deposit)
          channels.push({
            channelId: payload.voucher.channelId,
            network: "eip155:84532",
            channelConfig: payload.channelConfig,
            balance: payload.deposit.amount,
            chargedCumulativeAmount: "0",
            closed: false,
          });
        const channel = channels.find(
          (c) => c.channelId === payload.voucher.channelId,
        );
        if (
          BigInt(payload.voucher.maxClaimableAmount) !==
          BigInt(channel.chargedCumulativeAmount) + BigInt(quote.amount)
        )
          throw new Error("Incorrect cumulative voucher.");
        channel.chargedCumulativeAmount = payload.voucher.maxClaimableAmount;
        quote.paid = true;
        const quoteId = [...quotes].find(([, value]) => value === quote)[0];
        const paymentResponse = {
          success: true,
          network: "eip155:84532",
          payer: config.payer.address,
          transaction: "0x" + "1".repeat(64),
          extra: { chargedAmount: quote.amount },
        };
        settled.set(payment.extensions["payment-identifier"].info.id, {
          ...quote,
          id: quoteId,
          paymentResponse,
        });
        const work = quote.args;
        if (name === "materialize") {
          covered.add(JSON.stringify(work));
          return {
            outcome: "success",
            result: "materializing",
            job: { job_id: "job:1" },
            paymentResponse,
          };
        }
        const definition = functions.get(work.bound_function_id);
        const snapshot = snapshots.get(work.from_block);
        const values =
          definition.function_slug === "erc20.token_balance"
            ? config.wallets
                .filter((w) =>
                  sameAddress(w.address, definition.params.reads.owners[0]),
                )
                .flatMap((w) =>
                  snapshot[w.id] === "0"
                    ? []
                    : [
                        {
                          block: work.from_block,
                          token: config.token.address,
                          balance: snapshot[w.id],
                        },
                      ],
                )
            : [...records.values()]
                .filter((r) => r.block === work.from_block)
                .map((r) => ({
                  block: r.block,
                  from: address(r.from),
                  to: address(r.to),
                  amount: r.amountRaw,
                  count: "1",
                }));
        return { outcome: "success", values, paymentResponse };
      }
      if (name === "read" && !covered.has(JSON.stringify(args))) {
        if (options.rangeUnavailableResponse)
          return options.rangeUnavailableResponse(args);
        const key = JSON.stringify(args);
        if (options.existingMaterialization && !pendingRanges.has(key)) {
          pendingRanges.add(key);
          return {
            outcome: "error",
            kind: "range_unavailable",
            materializing: [
              { from_block: args.from_block, to_block: args.to_block },
            ],
          };
        }
        if (options.existingMaterialization) covered.add(key);
        else return { outcome: "error", kind: "range_unavailable" };
      }
      const id = `quote:${quotes.size + 1}`;
      const amount = String(name === "materialize" ? 120 : 21);
      quotes.set(id, { args, amount, verb: name });
      return {
        outcome: "payment_required",
        quote_id: id,
        lines: [{ label: name, units: 1, unit_price: Number(amount) / 1e6 }],
        accepts: [
          {
            scheme: "batch-settlement",
            network: options.network ?? "eip155:84532",
            asset: config.token.address,
            amount,
            payTo: address("treasury"),
            extra: {
              name: "USDC",
              version: "2",
              withdrawDelay: 172800,
              receiverAuthorizer: address("a"),
            },
          },
        ],
      };
    }
    throw new Error(`Unexpected tool ${name}`);
  }
  const server = createServer(async (request, response) => {
    if (request.method === "DELETE") {
      response.writeHead(200);
      response.end();
      return;
    }
    if (request.method === "GET") {
      response.writeHead(405);
      response.end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    if (message.id === undefined) {
      response.writeHead(202);
      response.end();
      return;
    }
    let result;
    if (message.method === "initialize")
      result = {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "local-peer", version: "1" },
      };
    else {
      try {
        const value = await tool(
          message.params.name,
          message.params.arguments,
          message.params._meta?.["x402/payment"],
        );
        if (value.outcome === "payment_required") {
          const { quote_id, lines, accepts } = value;
          const challenge = {
            x402Version: 2,
            error: value.error ?? options.paymentError ?? "payment_required",
            accepts: options.paymentOffers ?? accepts,
          };
          result = {
            content: [
              { type: "text", text: JSON.stringify(challenge) },
              { type: "text", text: JSON.stringify({ quote_id, lines }) },
            ],
            structuredContent: challenge,
            isError: true,
          };
          if (options.malformedChallenge) result.content.pop();
        } else {
          const { paymentResponse, ...body } = value;
          if (
            paymentResponse &&
            options.loseFirstSettlement &&
            (!options.loseSettlementFor ||
              message.params.name === options.loseSettlementFor) &&
            !lostSettlement &&
            message.params._meta?.["x402/payment"]?.payload?.voucher
              ?.maxClaimableAmount !== "0"
          ) {
            lostSettlement = true;
            response.destroy();
            return;
          }
          if (paymentResponse && options.wrongSettlement)
            paymentResponse.network = "eip155:1";
          result = {
            content: [{ type: "text", text: JSON.stringify(body) }],
            structuredContent: body,
            isError: false,
            ...(paymentResponse && !options.omitSettlement
              ? { _meta: { "x402/payment-response": paymentResponse } }
              : {}),
          };
        }
      } catch {
        response.destroy();
        return;
      }
    }
    response.writeHead(200, {
      "Content-Type": "application/json",
      "Mcp-Session-Id": "local-peer-session",
    });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const directory = await mkdtemp(join(tmpdir(), "live-demo-test-"));
  config.mcpUrl = `http://127.0.0.1:${server.address().port}/mcp`;
  t.after(async () => {
    await demo.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  let demo = await createLiveDemo({
    config,
    chain,
    mcp: await connectMcp(config.mcpUrl),
    directory,
    authorizePayment: options.authorizePayment,
  });
  return {
    env,
    config,
    chain,
    calls,
    directory,
    balances,
    channels,
    get demo() {
      return demo;
    },
    get prepares() {
      return prepares;
    },
    advanceBlock() {
      block++;
    },
    clearBindings() {
      functions.clear();
    },
    failNextPayment() {
      uncertain = true;
    },
    delayNextReceipt() {
      missReceipt = true;
    },
    async restart() {
      await demo.close();
      demo = await createLiveDemo({
        config,
        chain,
        mcp: await connectMcp(config.mcpUrl),
        directory,
        authorizePayment: options.authorizePayment,
      });
    },
  };
}
