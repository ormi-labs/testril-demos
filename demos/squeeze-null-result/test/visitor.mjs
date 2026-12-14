import { privateKeyToAccount } from "viem/accounts";
import { connectTestril } from "../src/testril.mjs";

// Public deterministic test keys. Never fund these accounts.
const walletKey = `0x${"0".repeat(63)}1`;
export const runKey = `0x${"0".repeat(63)}2`;
const salt = `0x${"0".repeat(64)}`;

export function visitorWallet() {
  const account = privateKeyToAccount(walletKey);
  const wallet = {
    address: account.address,
    signed: [],
    signTypedData(message) {
      wallet.signed.push(message.primaryType);
      return account.signTypedData(message);
    },
  };
  return wallet;
}

export function connectVisitor(
  url,
  wallet = visitorWallet(),
  fetcher,
  signatures = [],
  saveIntent = () => {},
) {
  const account = privateKeyToAccount(runKey);
  return connectTestril({
    url,
    wallet,
    authorizer: {
      address: account.address,
      signTypedData(message) {
        signatures.push(message.primaryType);
        return account.signTypedData(message);
      },
    },
    salt,
    saveIntent,
    name: "test",
    fetcher,
  });
}
