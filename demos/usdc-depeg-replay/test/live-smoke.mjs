if (process.env.ALLOW_PAID_SMOKE !== "1")
  throw new Error(
    "Set ALLOW_PAID_SMOKE=1 only after approving the paid smoke.",
  );

const { privateKeyToAccount } = await import("viem/accounts");
const { connectTestril } = await import("../src/testril.mjs");
const { newPress, runPress } = await import("../src/press.mjs");
const { runIdentity } = await import("../src/wallet.mjs");
const { appendFile, writeFile } = await import("node:fs/promises");

const walletKey = process.env.TESTRIL_PAYER_KEY;
if (!walletKey || !process.env.TESTRIL_MCP_URL)
  throw new Error(
    "Configure an authorized Base payer and TESTRIL_MCP_URL explicitly.",
  );

const journal = "live-smoke-payments.jsonl";
await writeFile(journal, "", { flag: "wx", mode: 0o600 });
const payments = [];
const { binds, run } = newPress();
await runPress({
  binds,
  run,
  connect: () =>
    connectTestril({
      url: process.env.TESTRIL_MCP_URL,
      wallet: privateKeyToAccount(walletKey),
      ...runIdentity(),
      name: "usdc-depeg-replay-smoke",
      async saveIntent(pending, settled) {
        await appendFile(journal, JSON.stringify({ pending, settled }) + "\n", {
          flush: true,
        });
        if (settled) payments.push(settled);
      },
    }),
});
if (run.state !== "done" || !run.report.checks.ok)
  throw new Error(run.error ?? "Replay checks failed.");
await writeFile(
  "live-smoke-run.json",
  JSON.stringify(
    {
      ...run,
      payments,
      metadata: { kind: "recorded", label: "Recorded Testril run" },
    },
    null,
    2,
  ) + "\n",
  { flag: "wx", mode: 0o600 },
);
