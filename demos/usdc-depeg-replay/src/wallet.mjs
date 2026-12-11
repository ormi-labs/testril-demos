import { createWalletClient, custom, hashDomain } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { asset, collector, escrow, same } from "./payments.mjs";
import { failure } from "./errors.mjs";

const domainTypes = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];

export async function connectWallet(ethereum) {
  const request = (method, params) => ethereum.request({ method, params });
  async function approve(action) {
    try {
      return await action();
    } catch (error) {
      if (error?.code === 4001 || error?.cause?.code === 4001)
        throw failure("WALLET_CANCELLED");
      throw failure("WALLET_UNAVAILABLE");
    }
  }
  const [address] = await approve(() => request("eth_requestAccounts"));
  if (!/^0x[0-9a-f]{40}$/i.test(address ?? ""))
    throw failure("WALLET_UNAVAILABLE");
  const wallet = createWalletClient({
    account: address,
    transport: custom(ethereum),
  });
  async function checkAccount() {
    if ((await request("eth_chainId")) !== "0x2105")
      throw failure("INVALID_PAYMENT_TERMS", { field: "network" });
    if (!same((await request("eth_accounts"))[0], address))
      throw failure("WALLET_UNAVAILABLE");
  }
  return {
    address,
    async signTypedData(message) {
      await checkAccount();
      const separator = await request("eth_call", [
        { to: asset, data: "0x3644e515" },
        "latest",
      ]);
      if (
        !same(
          separator,
          hashDomain({
            domain: message.domain,
            types: { EIP712Domain: domainTypes },
          }),
        )
      )
        throw failure("INVALID_PAYMENT_TERMS", { field: "asset" });
      for (const contract of [escrow, collector]) {
        const code = await request("eth_getCode", [contract, "latest"]);
        if (!/^0x(?:[0-9a-f]{2})+$/i.test(code ?? ""))
          throw failure("INVALID_PAYMENT_TERMS", { field: "channel" });
      }
      await checkAccount();
      return approve(() => wallet.signTypedData(message));
    },
  };
}

export function runIdentity() {
  return {
    authorizer: privateKeyToAccount(generatePrivateKey()),
    salt: generatePrivateKey(),
  };
}
