import { demoFailure } from "./errors.mjs";
import liveFixture from "../fixtures/live.json" with { type: "json" };
import { privateKeyToAccount } from "viem/accounts";
import { parseUsdc } from "../public/amounts.js";

export { liveFixture };

// No public RPC default: live mode needs an explicitly configured endpoint.
function requiredRpcUrl(value) {
  const url = value?.trim();
  if (!url)
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      "Set BASE_SEPOLIA_RPC_URL to the configured Base Sepolia RPC endpoint. There is no public default.",
      {},
    );
  return url;
}

export function liveConfig(env = process.env) {
  for (const name of ["TESTRIL_CHARGE_CAP_USDC", "TESTRIL_ESCROW_CAP_USDC"])
    if (BigInt(configuredAmount(env[name] ?? "0")) > 100000n)
      throw demoFailure(
        "LIVE_CONFIGURATION_INVALID",
        `${name} must not exceed the approved 0.1 test USDC limit.`,
      );
  const accounts = {};
  for (const wallet of liveFixture.wallets) {
    const expected =
      env[wallet.keyEnv.replace("PRIVATE_KEY", "ADDRESS")] ?? wallet.address;
    accounts[wallet.id] = account(wallet.keyEnv, expected, env);
  }
  const payer = account(
    "TESTRIL_PAYER_PRIVATE_KEY",
    env.TESTRIL_PAYER_ADDRESS ?? liveFixture.payer,
    env,
  );
  if (
    Object.values(accounts).some((a) => sameAddress(a.address, payer.address))
  )
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      "The Testril payer must be separate from the demo wallets.",
      {},
    );
  if (
    new Set(Object.values(accounts).map((a) => a.address.toLowerCase()))
      .size !== 3
  )
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      "Use three distinct demo wallets.",
      {},
    );
  return {
    ...liveFixture,
    wallets: liveFixture.wallets.map(({ keyEnv: _keyEnv, ...wallet }) => ({
      ...wallet,
      address: accounts[wallet.id].address,
    })),
    accounts,
    payer,
    rpcUrl: requiredRpcUrl(env.BASE_SEPOLIA_RPC_URL),
    mcpUrl: env.TESTRIL_MCP_URL ?? "https://dev.testril.ai/mcp",
    chargeCapRaw: configuredAmount(env.TESTRIL_CHARGE_CAP_USDC ?? "0"),
    depositCapRaw: configuredAmount(env.TESTRIL_ESCROW_CAP_USDC ?? "0"),
  };
}

function configuredAmount(value) {
  try {
    return parseUsdc(value);
  } catch {
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      "Configure payment caps as USDC amounts with up to six decimal places.",
    );
  }
}

function account(name, expected, env) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(env[name] ?? ""))
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      `${name} must be a local 0x-prefixed private key.`,
    );
  let result;
  try {
    result = privateKeyToAccount(env[name]);
  } catch {
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      `${name} is not a valid private key.`,
    );
  }
  if (!sameAddress(result.address, expected))
    throw demoFailure(
      "LIVE_CONFIGURATION_INVALID",
      `${name} does not match its configured public address.`,
    );
  return result;
}

export function sameAddress(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.toLowerCase() === b.toLowerCase()
  );
}
