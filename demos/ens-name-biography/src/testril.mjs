import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { x402Client } from "@x402/core/client";
import { toClientEvmSigner } from "@x402/evm";
import { BatchSettlementEvmScheme } from "@x402/evm/batch-settlement/client";
import { wrapMCPClientWithPayment } from "@x402/mcp";
import { privateKeyToAccount } from "viem/accounts";
import { refusal } from "./errors.mjs";

// Callers switch on each answer's `outcome`; the SDK's schema check only adds
// warnings for Testril's integer formats.
const acceptEveryResult = {
  getValidator: () => (data) => ({ valid: true, data }),
};

const larger = (a, b) => (a > b ? a : b);

export async function connectTestril({
  url,
  wallet,
  runKey,
  salt,
  storage,
  depositAtoms,
  name,
}) {
  const scheme = new BatchSettlementEvmScheme(wallet, {
    voucherSigner: toClientEvmSigner(privateKeyToAccount(runKey)),
    salt,
    storage,
    depositStrategy: ({ minimumDepositAmount }) =>
      larger(BigInt(minimumDepositAmount), depositAtoms),
  });
  const client = wrapMCPClientWithPayment(
    new Client(
      { name, version: "1" },
      { jsonSchemaValidator: acceptEveryResult },
    ),
    x402Client.fromConfig({
      schemes: [{ network: "eip155:*", client: scheme }],
      // depositStrategy sizes deposits from the visitor's budget, not one call's price.
      spendControls: false,
    }),
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return {
    async call(tool, args) {
      const result = await client.callTool(tool, args, { timeout: 120000 });
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    },
    close: () => client.close(),
  };
}

export function succeeded(answer, tool, functionSlug) {
  if (answer.outcome === "success") return answer;
  throw refusal(answer, tool, functionSlug);
}
