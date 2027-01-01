// Nansen accepts only one-off USDC authorizations: every page it sells needs
// its own signature from the paying address, and it offers no batch, "upto" or
// prepaid scheme. To avoid one wallet prompt per page, the visitor funds a
// temporary key that lives in this browser with exactly the amount the run may
// spend. That key signs the Nansen pages. Whatever it does not spend is
// returned to the visitor's wallet afterwards. No server ever sees the key.
import { encodeFunctionData, parseAbi, parseSignature } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { atoms, chargeCap, usdc } from "./model.js";
import { ensureBase, signPayment } from "./payments.js";

const storageKey = "testril-pool-flows:session-key";
const erc20 = parseAbi([
  "function transfer(address to, uint256 value)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
]);
const authorizationFields = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
];
const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();
const nonce = () =>
  `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, "0")).join("")}`;

// The saved key is the only way to recover unspent USDC after a closed tab.
export function loadSession(storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(storageKey));
    return /^0x[0-9a-f]{64}$/i.test(saved?.privateKey) &&
      /^0x[0-9a-f]{40}$/i.test(saved.owner)
      ? saved
      : null;
  } catch {
    return null;
  }
}
export function newSession(owner) {
  const privateKey = generatePrivateKey();
  return {
    privateKey,
    owner,
    address: privateKeyToAccount(privateKey).address,
  };
}
// Saved just before funding, so a key that never held USDC is never kept.
export const saveSession = (saved, storage = localStorage) =>
  storage.setItem(storageKey, JSON.stringify(saved));
export const forgetSession = (storage = localStorage) =>
  storage.removeItem(storageKey);

// Lets the existing signPayment run unchanged with the temporary key as payer.
export function sessionWallet(wallet, saved) {
  const account = privateKeyToAccount(saved.privateKey);
  return {
    request: ({ method, params }) => {
      if (method === "eth_accounts") return [account.address];
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_signTypedData_v4") {
        if (!same(params[0], account.address))
          throw new Error("Wrong signing address.");
        return account.signTypedData(JSON.parse(params[1]));
      }
      if (["eth_call", "eth_getCode"].includes(method))
        return wallet.request({ method, params });
      throw new Error("The temporary key cannot do that.");
    },
  };
}

export async function usdcBalance(wallet, address) {
  const result = await wallet.request({
    method: "eth_call",
    params: [
      {
        to: usdc,
        data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, "0")}`,
      },
      "latest",
    ],
  });
  if (!/^0x[0-9a-f]{1,64}$/i.test(result))
    throw new Error("Could not read the USDC balance.");
  return BigInt(result);
}

async function confirm(
  wallet,
  hash,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
) {
  for (let i = 0; i < 90; i++) {
    const receipt = await wallet.request({
      method: "eth_getTransactionReceipt",
      params: [hash],
    });
    if (receipt) {
      if (receipt.status !== "0x1")
        throw Object.assign(new Error("The transaction failed."), { hash });
      return;
    }
    await sleep(2000);
  }
  throw Object.assign(new Error("The transaction was not confirmed in time."), {
    hash,
    pending: true,
  });
}

// One wallet approval: a plain USDC transfer of the run's budget to the key.
export async function fund(wallet, saved, amount, sleep) {
  await ensureBase(wallet);
  const value = atoms(amount);
  const before = await usdcBalance(wallet, saved.address);
  const hash = await wallet.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: saved.owner,
        to: usdc,
        data: encodeFunctionData({
          abi: erc20,
          functionName: "transfer",
          args: [saved.address, value],
        }),
      },
    ],
  });
  await confirm(wallet, hash, sleep);
  if ((await usdcBalance(wallet, saved.address)) < before + value)
    throw new Error("The temporary key was not funded.");
  return hash;
}

// Returns what is left to the visitor and the confirmed transaction hash, or
// a zero value and no hash when nothing is left. The key has no ETH for gas,
// so it signs a transfer authorization and the visitor's wallet submits it.
// A failed or unconfirmed transaction throws an error carrying its `hash`.
export async function sweep(wallet, saved, sleep) {
  const account = privateKeyToAccount(saved.privateKey);
  const value = await usdcBalance(wallet, account.address);
  if (value === 0n) return { value: "0", hash: null };
  await ensureBase(wallet);
  const authorization = {
    from: account.address,
    to: saved.owner,
    value,
    validAfter: 0n,
    validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600),
    nonce: nonce(),
  };
  const signature = await account.signTypedData({
    domain: {
      name: "USD Coin",
      version: "2",
      chainId: 8453,
      verifyingContract: usdc,
    },
    types: { TransferWithAuthorization: authorizationFields },
    primaryType: "TransferWithAuthorization",
    message: authorization,
  });
  const { r, s, v, yParity } = parseSignature(signature);
  const hash = await wallet.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: saved.owner,
        to: usdc,
        data: encodeFunctionData({
          abi: erc20,
          functionName: "transferWithAuthorization",
          args: [
            authorization.from,
            authorization.to,
            authorization.value,
            authorization.validAfter,
            authorization.validBefore,
            authorization.nonce,
            Number(v ?? 27n + BigInt(yParity)),
            r,
            s,
          ],
        }),
      },
    ],
  });
  await confirm(wallet, hash, sleep);
  return { value: value.toString(), hash };
}

// Pays a run's Nansen pages from the temporary key. `cover` is asked before
// each page: it funds the key once (after `confirmFunding` approves the
// total) and says whether the key can pay this page. When it says no, the run
// falls back to approving that page in the wallet.
export function batchedPayments({
  wallet,
  saved,
  remember,
  confirmFunding,
  sleep,
}) {
  const key = sessionWallet(wallet, saved);
  const state = { ready: false, failed: false, remaining: 0n };
  return {
    address: saved.address,
    async cover(amount, calls) {
      if (state.failed) return false;
      if (!state.ready) {
        try {
          await ensureBase(wallet);
          state.remaining = await usdcBalance(wallet, saved.address);
          const needed = atoms(amount) * BigInt(Math.max(calls, 1));
          const budget = needed > atoms(chargeCap) ? atoms(chargeCap) : needed;
          const top = budget > state.remaining ? budget - state.remaining : 0n;
          if (top > 0n) {
            if (!(await confirmFunding({ budget, top, calls })))
              throw new Error("Funding declined.");
            remember(saved);
            await fund(wallet, saved, top.toString(), sleep);
            state.remaining += top;
          }
          state.ready = true;
        } catch {
          state.failed = true;
          return false;
        }
      }
      return state.remaining >= atoms(amount);
    },
    sign(reply) {
      state.remaining -= atoms(reply.accepted.amount);
      return signPayment(
        key,
        saved.address,
        reply.challenge,
        reply.accepted,
        reply.plan,
      );
    },
  };
}
