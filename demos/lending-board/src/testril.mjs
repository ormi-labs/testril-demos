import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describeFailure, failure, refusal } from "./errors.mjs";
import { paymentSession } from "./payments.mjs";

const acceptEveryResult = {
  getValidator: () => (data) => ({ valid: true, data }),
};

export async function connectTestril({
  url,
  wallet,
  authorizer,
  salt,
  saveIntent,
  name,
  fetcher,
}) {
  const client = new Client(
    { name, version: "1" },
    { jsonSchemaValidator: acceptEveryResult },
  );
  const session = paymentSession({ wallet, authorizer, salt, saveIntent });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: fetcher,
  });
  try {
    await client.connect(transport);
  } catch {
    await client.close().catch(() => {});
    throw failure("PROVIDER_UNAVAILABLE", {
      provider: "testril",
      operation: "initialize",
    });
  }
  return {
    async call(tool, args) {
      async function call(payment) {
        const result = await client.callTool(
          {
            name: tool,
            arguments: args,
            ...(payment && { _meta: { "x402/payment": payment } }),
          },
          undefined,
          { timeout: 60000 },
        );
        const value =
          result.structuredContent ?? JSON.parse(result.content[0].text);
        const answer =
          value?.x402Version === 2
            ? { ...value, ...JSON.parse(result.content[1]?.text ?? "{}") }
            : value;
        return { answer, receipt: result._meta?.["x402/payment-response"] };
      }
      try {
        const { answer } = await call();
        if (answer?.x402Version === undefined) {
          const unpaid = { ...answer };
          delete unpaid.receipt;
          return unpaid;
        }
        if (!["read", "materialize"].includes(tool))
          throw failure("INVALID_PAYMENT_TERMS", { field: "operation" });
        return await session.pay(answer, tool, call);
      } catch (error) {
        if (describeFailure(error)) throw error;
        throw failure("PROVIDER_UNAVAILABLE", {
          provider: "testril",
          operation: tool,
        });
      }
    },
    close: () => client.close(),
  };
}

export function succeeded(answer, tool, functionSlug) {
  if (answer.outcome === "success") return answer;
  throw refusal(answer, tool, functionSlug);
}
