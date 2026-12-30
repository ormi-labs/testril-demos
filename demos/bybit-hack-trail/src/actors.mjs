export const tokens = [
  {
    symbol: "stETH",
    address: "0xae7ab96520de3a18e5e111b5eaab095312d7fe84",
    source: {
      label: "Lido deployed contracts",
      url: "https://docs.lido.fi/deployed-contracts/",
    },
  },
  {
    symbol: "mETH",
    address: "0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa",
    source: {
      label: "Mantle mETH Protocol docs",
      url: "https://docs.mantle.xyz/meth/components/smart-contracts/staking-meth",
    },
  },
  {
    symbol: "cmETH",
    address: "0xe6829d9a7ee3040e1276fa75293bde931859e8fa",
    source: {
      label: "Mantle cmETH Protocol docs",
      url: "https://docs.mantle.xyz/meth/components/smart-contracts/restaking-cmeth",
    },
  },
];

export const etherscan = (label, address) => ({
  label: `Etherscan label "${label}"`,
  url: `https://etherscan.io/address/${address}`,
});
export const fbi = {
  label: "FBI PSA250226 (per the FBI)",
  url: "https://www.ic3.gov/PSA/2025/PSA250226",
};
const timeline = {
  label: "Bybit security incident timeline",
  url: "https://www.bybit.com/en/learn/this-week-in-bybit/bybit-security-incident-timeline",
};
export const methProtocol = {
  label: "mETH Protocol incident update",
  url: "https://methprotocol.xyz/blog/announcements/meth-protocol-update-regarding-bybit-security-incident",
};
export const bybitCeo = {
  label: "The Block: Bybit CEO on the laundering",
  url: "https://www.theblock.co/post/344384/bybit-ceo-says-20-from-1-4-billion-theft-has-gone-dark-as-hackers-swap-to-bitcoin",
};
export const certik = {
  label: "CertiK Bybit incident analysis",
  url: "https://www.certik.com/skynet-report/bybit-incident-technical-analysis",
};

// Role-first names for the page. The Etherscan label keeps the number that
// the public sources use.
function wallet(id, role, etherscanLabel, address, ...extraSources) {
  return {
    id,
    label: role,
    etherscanLabel,
    address,
    sources: [etherscan(etherscanLabel, address), ...extraSources],
  };
}

export const wallets = [
  wallet(
    "cold1",
    "Bybit Cold Wallet 1",
    "Bybit: Cold Wallet 1",
    "0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4",
    timeline,
  ),
  wallet(
    "exp1",
    "Primary Receiver",
    "Bybit Exploiter 1",
    "0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  ),
  wallet(
    "exp2",
    "DEX Swapper",
    "Bybit Exploiter 2",
    "0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e",
    fbi,
  ),
  wallet(
    "exp4",
    "cmETH Holder",
    "Bybit Exploiter 4",
    "0x1542368a03ad1f03d96d51b414f4738961cf4443",
    fbi,
  ),
  wallet(
    "exp5",
    "Swap Consolidator",
    "Bybit Exploiter 5",
    "0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92",
    fbi,
  ),
];
export const [cold1, exp1, exp2, exp4, exp5] = wallets;
export const walletOfAddress = new Map(
  wallets.map((entry) => [entry.address, entry]),
);

// The Safe contract the signers were tricked into installing. It never holds
// funds, so it is named once in the Takeover copy and is not a balance owner.
export const sweeper = {
  label: "Sweeper contract",
  address: "0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516",
  source: etherscan(
    "Bybit Exploiter 55",
    "0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516",
  ),
};

// Where the DEX Swapper sent its stETH and mETH, and what it was sent for.
export const venues = [
  {
    id: "paraswap",
    label: "ParaSwap",
    address: "0x6bb000067005450704003100632eb93ea00c0000",
    symbol: "stETH",
  },
  {
    id: "dodo",
    label: "DODO",
    address: "0xfe837a3530dd566401d35befcd55582af7c4dffc",
    symbol: "stETH",
  },
  {
    id: "uniswap",
    label: "Uniswap",
    address: "0x04708077eca6bb527a5bbbd6358ffb043a9c1c14",
    symbol: "mETH",
  },
];

export const delayedWithdraw = "0x12be34be067ebd201f6eaf78a861d90b2a66b113";
export const zeroAddress = "0x0000000000000000000000000000000000000000";
export const recoveryAddress = "0x849738999ba1f3d995d28bdb35efa2e47b4c8203";

// Transfers that are not part of the theft. The first sender pushed stETH dust
// on the Primary Receiver after the theft. The poisoning sender starts with
// 0xa4b24033; only zero-value transfers are matched, so its full address is
// not needed.
export const unsolicited = new Map([
  ["0xa7f5d0c2b6dad000abc3a5f0db7386041ef27bb8", "unsolicited stETH dust"],
]);
// Non-zero transfers with this sender are address poisoning too, not stolen funds.
export const poisoningPrefix = "0xa4b24033";
export const poisoningReason = "address poisoning";
export const zeroValueReason = "zero-value address poisoning";

// Facts that no Testril read provides. Each one names its source.
export const outside = {
  cmethRecoveredAt: "2025-02-22T09",
  laundering: {
    reportedOn: "2025-03-04T00",
    bitcoinShare: 83,
    bitcoinWallets: 6954,
    untraceableShare: 20,
    frozenShare: 3,
    source: bybitCeo,
  },
  consolidatorTransfersOn3Mar: 45,
  venueEthProceeds: [
    { id: "paraswap", eth: "74,812.0029" },
    { id: "dodo", eth: "15,133.7933" },
    { id: "uniswap", eth: "8,102.1096" },
  ],
};

export const dispersalStepWei = 10000n * 10n ** 18n;
