import {
  createPublicClient,
  createWalletClient,
  custom,
  numberToHex,
} from "viem";
import { generatePrivateKey } from "viem/accounts";

const prefix = "testril-demo";

export async function connectWallet(ethereum) {
  const [address] = await ethereum.request({ method: "eth_requestAccounts" });
  const transport = custom(ethereum);
  const wallet = createWalletClient({ account: address, transport });
  const chain = createPublicClient({ transport });
  return {
    address,
    async signTypedData(message) {
      const chainId = numberToHex(Number(message.domain.chainId));
      if ((await ethereum.request({ method: "eth_chainId" })) !== chainId)
        await ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId }],
        });
      return wallet.signTypedData(message);
    },
    readContract: (args) => chain.readContract(args),
  };
}

export function runIdentity(storage, address) {
  const key = `${prefix}:run-key:${address.toLowerCase()}`;
  const saved = storage.getItem(key);
  if (saved) return JSON.parse(saved);
  const identity = { runKey: generatePrivateKey(), salt: generatePrivateKey() };
  storage.setItem(key, JSON.stringify(identity));
  return identity;
}

export function channelStorage(storage) {
  const key = (channel) => `${prefix}:channel:${channel}`;
  return {
    async get(channel) {
      const saved = storage.getItem(key(channel));
      return saved ? JSON.parse(saved) : undefined;
    },
    async set(channel, context) {
      storage.setItem(key(channel), JSON.stringify(context));
    },
    async delete(channel) {
      storage.removeItem(key(channel));
    },
  };
}
