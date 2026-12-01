import { createClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { tempo } from "viem/chains";
import { duneMppLive, runDunePoolTransfers } from "./dune-mpp.mjs";

if (duneMppLive !== true) {
  console.error(
    "Dune MPP is switched off: Dune's payment endpoint returns an internal error.",
  );
  process.exit(1);
}

const key = process.env.DUNE_MPP_PAYER_PRIVATE_KEY ?? "";
const expected = process.env.DUNE_MPP_PAYER_ADDRESS ?? "";
const rpcUrl = process.env.DUNE_MPP_RPC_URL ?? "";
if (
  !/^0x[0-9a-fA-F]{64}$/.test(key) ||
  !/^0x[0-9a-fA-F]{40}$/.test(expected) ||
  !/^https:\/\//.test(rpcUrl)
) {
  console.error(
    "Set DUNE_MPP_PAYER_PRIVATE_KEY, DUNE_MPP_PAYER_ADDRESS, and DUNE_MPP_RPC_URL.",
  );
  process.exit(1);
}
const account = privateKeyToAccount(key);
if (account.address.toLowerCase() !== expected.toLowerCase()) {
  console.error("DUNE_MPP_PAYER_ADDRESS does not match the payer key.");
  process.exit(1);
}
const tempoClient = createClient({ chain: tempo, transport: http(rpcUrl) });
const result = await runDunePoolTransfers({
  paid: true,
  account,
  transport: globalThis.fetch,
  rpc: (args) => tempoClient.request(args),
});
console.log(
  JSON.stringify({
    rows: result.rows.length,
    cost: result.cost,
    timing: result.timing,
  }),
);
