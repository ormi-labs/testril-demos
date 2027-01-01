import { test, expect } from "@playwright/test";
import { access, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { account, separator } from "./peers.mjs";
import { phaseDuration, vsTestrilTime } from "../public/model.js";

const recording = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../public/recordings/${name}`, import.meta.url),
      "utf8",
    ),
  );
const elapsed = (ms) => `${(ms / 1000).toFixed(2)} s`;
const day = recording("day-2026-12-16.json");
const totals = recording("totals-2026-12-16.json");
const dayRead = [
  phaseDuration(day.providers.testril, "query"),
  phaseDuration(day.providers.nansen, "query"),
];
const totalsRead = [
  phaseDuration(totals.providers.testril, "query"),
  phaseDuration(totals.providers.nansen, "query"),
];

const metric = (page, name, method = "transfers") =>
  page.locator(`#${method}-comparison [data-metric="${name}"]`);
const reading = (page, provider, name, method) =>
  metric(page, name, method).locator(`[data-provider="${provider}"] strong`);
const relative = (page, provider, name, method) =>
  metric(page, name, method).locator(`[data-provider="${provider}"] .relative`);
const unavailable = (page, provider, name, method) =>
  metric(page, name, method).locator(
    `[data-provider="${provider}"] .unavailable`,
  );

async function assertMetricRowsAlign(page, method = "transfers") {
  for (const provider of ["testril", "nansen", "dune", "allium"]) {
    for (const sel of [".metric-value", ".bar-slot", ".relative"]) {
      const box = (name) =>
        metric(page, name, method)
          .locator(`[data-provider="${provider}"] ${sel}`)
          .evaluate((e) => {
            const r = e.getBoundingClientRect();
            return { top: r.top, height: r.height };
          });
      const cost = await box("cost");
      const time = await box("time");
      expect(
        Math.abs(cost.top - time.top),
        `${method} ${provider} ${sel} top`,
      ).toBeLessThan(1);
      expect(
        Math.abs(cost.height - time.height),
        `${method} ${provider} ${sel} height`,
      ).toBeLessThan(1);
    }
  }
}

async function assertUnavailableAtBarLevel(page, method = "transfers") {
  for (const name of ["cost", "time"]) {
    const barGap = await metric(page, name, method)
      .locator('[data-provider="testril"]')
      .evaluate((row) => {
        const value = row
          .querySelector(".metric-value")
          .getBoundingClientRect();
        const bar = row.querySelector(".bar-slot").getBoundingClientRect();
        return bar.top - value.bottom;
      });
    for (const provider of ["dune", "allium"]) {
      const statusGap = await metric(page, name, method)
        .locator(`[data-provider="${provider}"]`)
        .evaluate((row) => {
          const value = row
            .querySelector(".metric-value")
            .getBoundingClientRect();
          const status = row
            .querySelector(".unavailable")
            .getBoundingClientRect();
          return status.top - value.bottom;
        });
      expect(
        Math.abs(statusGap - barGap),
        `${method} ${name} ${provider} N/A vs bar gap`,
      ).toBeLessThan(2);
    }
  }
}

async function assertProviderNamesBold(page, method = "transfers") {
  for (const provider of ["testril", "nansen", "dune", "allium"]) {
    const weight = await metric(page, "cost", method)
      .locator(`[data-provider="${provider}"] .metric-value > span`)
      .evaluate((e) => getComputedStyle(e).fontWeight);
    expect(weight, `${method} ${provider} name weight`).toBe("700");
  }
}

async function measureProviderNameSpacing(page, method = "transfers") {
  const result = {};
  for (const name of ["cost", "time"]) {
    const gaps = await metric(page, name, method).evaluate((root) => {
      const lastVisibleBottom = (row) => {
        const note = row.querySelector(".relative");
        const unavailable = row.querySelector(".unavailable");
        const bar = row.querySelector(".bar-track");
        const noteShown =
          note &&
          note.childNodes.length &&
          getComputedStyle(note).display !== "none";
        const unavailableShown =
          unavailable &&
          unavailable.childNodes.length &&
          getComputedStyle(unavailable).display !== "none";
        const barShown =
          bar &&
          !bar.classList.contains("is-unused") &&
          getComputedStyle(bar).display !== "none" &&
          getComputedStyle(bar).visibility !== "hidden";
        const el = noteShown
          ? note
          : unavailableShown
            ? unavailable
            : barShown
              ? bar
              : row;
        return el.getBoundingClientRect().bottom;
      };
      const nameTop = (row) =>
        row.querySelector(".metric-value").getBoundingClientRect().top;
      const rows = [...root.querySelectorAll("[data-provider]")];
      const labels = ["testril→nansen", "nansen→dune", "dune→allium"];
      const out = {};
      for (let i = 0; i < 3; i++) {
        out[labels[i]] =
          Math.round(
            (nameTop(rows[i + 1]) - lastVisibleBottom(rows[i])) * 100,
          ) / 100;
      }
      return out;
    });
    const guide = gaps["testril→nansen"];
    for (const [label, gap] of Object.entries(gaps)) {
      expect(
        Math.abs(gap - guide),
        `${method} ${name} ${label} ${gap} vs guide ${guide}`,
      ).toBeLessThanOrEqual(1);
    }
    result[name] = gaps;
  }
  return result;
}

async function installWallet(page, { rejectSend = false } = {}) {
  await page.exposeFunction("signTestData", (value) =>
    account.signTypedData(value),
  );
  await page.addInitScript(
    ({ address, separator, rejectSend }) => {
      window.testSignatures = 0;
      window.testTypes = [];
      window.testTransactions = [];
      window.testBalances = {};
      const word = (data, i) => data.slice(10 + i * 64, 74 + i * 64);
      const at = (data, i) => `0x${word(data, i).slice(24)}`;
      const add = (who, value) => {
        const key = who.toLowerCase();
        window.testBalances[key] = (window.testBalances[key] ?? 0n) + value;
      };
      window.testRevoked = 0;
      window.testReceipt = { status: "0x1" };
      window.ethereum = {
        async request({ method, params }) {
          if (["eth_accounts", "eth_requestAccounts"].includes(method))
            return [address];
          if (method === "eth_chainId") return "0x2105";
          if (method === "eth_call") {
            const { data } = params[0];
            return data.startsWith("0x70a08231")
              ? `0x${(window.testBalances[at(data, 0).toLowerCase()] ?? 0n).toString(16)}`
              : separator;
          }
          if (method === "eth_getCode") return "0x6000";
          if (method === "wallet_revokePermissions") {
            window.testRevoked++;
            return null;
          }
          if (method === "eth_signTypedData_v4") {
            window.testSignatures++;
            window.testTypes.push(JSON.parse(params[1]).primaryType);
            return window.signTestData(JSON.parse(params[1]));
          }
          if (method === "eth_sendTransaction") {
            if (rejectSend) throw new Error("User rejected the request.");
            const { data } = params[0];
            window.testTransactions.push(params[0]);
            if (data.startsWith("0xa9059cbb"))
              add(at(data, 0), BigInt(`0x${word(data, 1)}`));
            else if (data.startsWith("0xe3ee160e")) {
              add(at(data, 0), -BigInt(`0x${word(data, 2)}`));
              add(at(data, 1), BigInt(`0x${word(data, 2)}`));
            } else throw new Error("Unexpected transaction");
            return `0x${"11".repeat(32)}`;
          }
          if (method === "eth_getTransactionReceipt") return window.testReceipt;
          throw new Error("Unexpected wallet request");
        },
      };
    },
    { address: account.address, separator, rejectSend },
  );
}

test("historical layout gives cost and time equal prominence and exposes both full ledgers", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const paid = [];
  page.on("request", (r) => {
    if (r.method() === "POST") paid.push(r.url());
  });
  await page.goto("/");
  await expect(page.locator("#summary-agreement")).toBeEmpty();
  await page.getByText("Transfer ledger", { exact: true }).click();
  await expect(page.locator("#agreement")).toBeEmpty();
  await expect(page.locator("#agreement")).toBeHidden();
  await page.getByText("Transfer ledger", { exact: true }).click();
  for (const heading of ["All transfers", "Daily totals", "Run details"])
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
  await expect(reading(page, "testril", "cost")).toHaveText("$0.000349");
  await expect(reading(page, "nansen", "cost")).toHaveText("$0.750000");
  await expect(reading(page, "testril", "time")).toHaveText(
    elapsed(dayRead[0]),
  );
  await expect(reading(page, "nansen", "time")).toHaveText(elapsed(dayRead[1]));
  await expect(reading(page, "dune", "cost")).toBeEmpty();
  await expect(reading(page, "dune", "time")).toBeEmpty();
  await expect(reading(page, "allium", "cost")).toBeEmpty();
  await expect(reading(page, "allium", "time")).toBeEmpty();
  await expect(relative(page, "testril", "cost")).toBeEmpty();
  await expect(relative(page, "testril", "time")).toBeEmpty();
  await expect(relative(page, "nansen", "cost")).toHaveText(
    "2149× Testril's cost",
  );
  await expect(relative(page, "nansen", "time")).toHaveText(
    vsTestrilTime(dayRead[1], dayRead[0]),
  );
  await expect(relative(page, "dune", "cost")).toBeEmpty();
  await expect(relative(page, "dune", "time")).toBeEmpty();
  await expect(relative(page, "allium", "cost")).toBeEmpty();
  await expect(relative(page, "allium", "time")).toBeEmpty();
  await expect(unavailable(page, "dune", "cost")).toHaveText("N/A†");
  await expect(unavailable(page, "dune", "time")).toHaveText("N/A†");
  await expect(unavailable(page, "allium", "cost")).toHaveText("N/A††");
  await expect(unavailable(page, "allium", "time")).toHaveText("N/A††");
  await expect(unavailable(page, "dune", "cost").locator("sup")).toHaveText(
    "†",
  );
  await expect(unavailable(page, "allium", "cost").locator("sup")).toHaveText(
    "††",
  );
  await assertUnavailableAtBarLevel(page);
  await assertProviderNamesBold(page);
  await measureProviderNameSpacing(page);
  await expect(page.locator(".advantage")).toHaveCount(0);
  await expect(
    metric(page, "cost").locator('[data-provider="dune"] .bar-track'),
  ).toHaveCount(1);
  await expect(
    metric(page, "cost").locator('[data-provider="dune"] .bar-track'),
  ).not.toBeVisible();
  await expect(
    metric(page, "cost").locator('[data-provider="allium"] .bar-track'),
  ).toHaveCount(1);
  await expect(
    metric(page, "cost").locator('[data-provider="allium"] .bar-track'),
  ).not.toBeVisible();
  expect(
    await reading(page, "testril", "cost").evaluate(
      (e) => getComputedStyle(e).fontSize,
    ),
  ).toBe(
    await reading(page, "testril", "time").evaluate(
      (e) => getComputedStyle(e).fontSize,
    ),
  );
  await expect(
    page.getByText("Compare USDC flows", { exact: true }),
  ).toBeVisible();
  await expect(metric(page, "cost").getByRole("heading")).toHaveText(
    "Read-only cost",
  );
  await expect(metric(page, "time").getByRole("heading")).toHaveText("Time");
  const costBars = metric(page, "cost").locator(
    '[data-provider="testril"] .bar-track, [data-provider="nansen"] .bar-track',
  );
  for (const bar of await costBars.all()) {
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute("aria-hidden", "true");
  }
  const [testrilShare, nansenShare] = await costBars.evaluateAll((tracks) =>
    tracks.map(
      (track) =>
        track.firstElementChild.getBoundingClientRect().width /
        track.getBoundingClientRect().width,
    ),
  );
  expect(testrilShare).toBeGreaterThan(0);
  expect(testrilShare).toBeLessThan(0.02);
  expect(nansenShare).toBe(1);
  await expect(page.locator("#transfer-count")).toHaveText("7772");
  await expect(page.locator("#totals-summary-agreement")).toBeEmpty();
  await expect(reading(page, "testril", "cost", "totals")).toHaveText(
    "$0.000042",
  );
  await expect(reading(page, "nansen", "cost", "totals")).toHaveText(
    "$0.100000",
  );
  await expect(reading(page, "dune", "cost", "totals")).toBeEmpty();
  await expect(reading(page, "dune", "time", "totals")).toBeEmpty();
  await expect(reading(page, "allium", "cost", "totals")).toBeEmpty();
  await expect(reading(page, "allium", "time", "totals")).toBeEmpty();
  await expect(relative(page, "testril", "cost", "totals")).toBeEmpty();
  await expect(relative(page, "nansen", "cost", "totals")).toHaveText(
    "2381× Testril's cost",
  );
  for (const [method, testril, nansen, ratio] of [
    ["transfers", "$0.000902", "$0.750000", "831×"],
    ["totals", "$0.000079", "$0.100000", "1266×"],
  ]) {
    const readWrite = metric(page, "read-write", method);
    await expect(readWrite.getByRole("heading")).toHaveText("Read-write cost");
    await expect(readWrite.locator("strong")).toHaveText([testril, nansen]);
    await expect(readWrite.locator(".relative")).toHaveText(
      `${ratio} Testril's cost`,
    );
    await expect(
      readWrite.getByText("Includes Testril preparation paid in this run."),
    ).toBeVisible();
    await expect(
      readWrite.getByText(
        "Nansen’s write/indexing cost is unknown and excluded.",
      ),
    ).toBeVisible();
  }
  await expect(relative(page, "nansen", "time", "totals")).toHaveText(
    vsTestrilTime(totalsRead[1], totalsRead[0]),
  );
  await expect(relative(page, "dune", "cost", "totals")).toBeEmpty();
  await expect(relative(page, "allium", "cost", "totals")).toBeEmpty();
  await expect(unavailable(page, "dune", "cost", "totals")).toHaveText("N/A†");
  await expect(unavailable(page, "allium", "cost", "totals")).toHaveText(
    "N/A††",
  );
  await expect(
    unavailable(page, "dune", "cost", "totals").locator("sup"),
  ).toHaveText("†");
  await expect(
    unavailable(page, "allium", "cost", "totals").locator("sup"),
  ).toHaveText("††");
  await expect(reading(page, "testril", "time", "totals")).toHaveText(
    elapsed(totalsRead[0]),
  );
  await expect(reading(page, "nansen", "time", "totals")).toHaveText(
    elapsed(totalsRead[1]),
  );
  await assertMetricRowsAlign(page);
  await assertMetricRowsAlign(page, "totals");
  await assertUnavailableAtBarLevel(page, "totals");
  await assertProviderNamesBold(page, "totals");
  await measureProviderNameSpacing(page, "totals");
  await page.selectOption("#comparison-method", "totals");
  await expect(reading(page, "testril", "cost")).toHaveText("$0.000349");
  await expect(page.locator("#agreement")).toBeEmpty();
  await expect(page.locator("#transfer-count")).toHaveText("7772");
  await expect(page.locator("#report-window")).toHaveText("Day: 2026-12-16");
  await page.getByText("Counterparty totals", { exact: true }).click();
  await expect(page.locator("#transfers tr")).toHaveCount(976);
  await page.selectOption("#ledger-provider", "nansen");
  await expect(page.locator("#transfers tr")).toHaveCount(976);
  await page.selectOption("#ledger-provider", "testril");
  await page.selectOption("#comparison-method", "transactions");
  await expect(page.locator("#recorded-scope")).toHaveText(
    /Day: 2026-12-16\s+Pool:\s+Uni V3 USDC\/WETH ↗/,
  );
  const poolLink = page.getByRole("link", { name: "Uni V3 USDC/WETH ↗" });
  await expect(poolLink).toHaveAttribute(
    "href",
    "https://etherscan.io/address/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",
  );
  await expect(poolLink).toHaveAttribute("target", "_blank");
  await expect(poolLink).toHaveAttribute("rel", "noopener");
  await expect(page.locator(".full-costs")).not.toHaveAttribute("open");
  await page.getByText("Full costs & times", { exact: true }).click();
  const preparation = page.getByRole("row", { name: /^Data prep/ });
  await expect(preparation.locator("td").nth(0)).toHaveText("$0.000553");
  await expect(preparation.locator("td").nth(1)).toHaveText("8.99 s");
  await expect(preparation.locator("td").nth(2)).toHaveText("Unknown");
  await expect(page.locator("#testril-query-time")).toHaveText(
    elapsed(dayRead[0]),
  );
  await expect(page.locator("#nansen-query-time")).toHaveText(
    elapsed(dayRead[1]),
  );
  await expect(page.getByRole("columnheader", { name: "Cost" })).toHaveCount(4);
  await expect(
    page.getByRole("columnheader", { name: "Dune (MPP)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Allium" }),
  ).toBeVisible();
  await expect(page.locator("#dune-query-cost")).toHaveText("N/A†");
  await expect(page.locator("#dune-query-time")).toHaveText("N/A†");
  await expect(page.locator("#allium-query-cost")).toHaveText("N/A††");
  await expect(page.locator("#allium-query-time")).toHaveText("N/A††");
  await expect(page.locator("#dune-query-cost").locator("sup")).toHaveText("†");
  await expect(page.locator("#allium-query-cost").locator("sup")).toHaveText(
    "††",
  );
  expect(
    await page
      .locator("#testril-query-time")
      .evaluate((e) => getComputedStyle(e).textAlign),
  ).toBe("right");
  const provenance = page.getByRole("row", { name: /^Provenance/ });
  await expect(provenance.locator("td").nth(2)).toHaveText("N/A");
  await expect(provenance.getByRole("link")).toHaveAttribute(
    "href",
    "https://testril.si/blog/why-provenance-matters/",
  );
  await expect(page.getByText("USDC IN", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Check Testril’s work", { exact: true }),
  ).toHaveCount(0);
  const source = page.locator("footer a");
  await expect(source).toHaveText("View Source ↗");
  await expect(source.locator('span[aria-hidden="true"]')).toHaveText("↗");
  await expect(source).toHaveAttribute(
    "href",
    "https://github.com/ormi-labs/testril-demos/tree/main/demos/pool-flows",
  );
  await expect(source).toHaveAttribute("target", "_blank");
  await expect(source).toHaveAttribute("rel", "noopener noreferrer");
  await expect(source).not.toHaveAttribute("download", /.*/);
  await page.getByText("Payment evidence", { exact: true }).click();
  await expect(page.locator("#payment-evidence")).toContainText("2 payments");
  await expect(page.locator("#payment-evidence")).toContainText("75 payments");
  const footnotes = page.locator("#provider-footnotes");
  await expect(footnotes).toHaveCount(1);
  await expect(page.locator(".method .provider-status-notes")).toHaveCount(0);
  await expect(footnotes).toContainText(
    "was removed from the Dune API in Dec 2026",
  );
  await expect(footnotes).toContainText(
    "every request to its agent host (agents.allium.so) redirected",
  );
  await expect(footnotes.locator("strong")).toHaveText(["Dune", "Allium"]);
  await expect(footnotes.locator("sup")).toHaveText(["†", "††"]);
  await expect(
    footnotes.getByRole("link", { name: "changelog" }),
  ).toHaveAttribute(
    "href",
    "https://docs.dune.com/docs/changelog#machine-payments-protocol-mpp",
  );
  await expect(
    footnotes.getByRole("link", { name: "pricing" }),
  ).toHaveAttribute(
    "href",
    "https://docs.dune.com/learning/how-tos/credit-system",
  );
  await expect(footnotes.getByRole("link", { name: "docs" })).toHaveAttribute(
    "href",
    "https://docs.allium.so/api/developer/machine-payments",
  );
  await expect(page.locator("#payment-evidence")).not.toContainText(
    "was removed from the Dune API in Dec 2026",
  );
  await expect(page.locator("#payment-evidence")).not.toContainText(
    "agents.allium.so",
  );
  await page.getByText("Full costs & times", { exact: true }).click();
  const screenshots = new URL("../../../docs/screenshots/", import.meta.url);
  const screenshotPath = await access(screenshots)
    .then(() =>
      fileURLToPath(
        new URL(`pool-flows-${info.project.name}.png`, screenshots),
      ),
    )
    .catch(() => info.outputPath("historical.png"));
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await page.getByText("Transfer ledger", { exact: true }).click();
  await expect(page.locator("#transfers tr")).toHaveCount(7772);
  await page.selectOption("#ledger-provider", "nansen");
  await expect(page.locator("#transfers tr")).toHaveCount(7772);
  await expect(page.locator("#ledger-caption")).toContainText(
    "Nansen: 7772 transfers · complete ledger",
  );
  expect(paid).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(page.locator("#report-date")).toBeVisible();
  await expect(page.locator("#wallet-help")).toHaveText(
    "Pay in USDC on Base. Approve each Testril purchase; fund Nansen’s pages once.",
  );
  await expect(page.getByText("Spending limits")).toHaveCount(0);
  await expect(reading(page, "testril", "cost")).toHaveText("—");
  await expect(relative(page, "testril", "cost")).toBeEmpty();
  await expect(relative(page, "nansen", "cost")).toBeEmpty();
  await expect(relative(page, "dune", "cost")).toBeEmpty();
  await expect(relative(page, "allium", "cost")).toBeEmpty();
  await expect(unavailable(page, "dune", "cost")).toHaveText("N/A†");
  await expect(unavailable(page, "allium", "cost")).toHaveText("N/A††");
  await expect(page.locator(".bar-track:visible")).toHaveCount(0);
  await expect(page.locator(".advantage")).toHaveCount(0);
  await assertMetricRowsAlign(page);
  await assertUnavailableAtBarLevel(page);
  await assertProviderNamesBold(page);
  await measureProviderNameSpacing(page);
  await expect(poolLink).toBeVisible();
  await expect(page.locator("#recorded-scope")).toBeHidden();
  await expect(page.locator("#transfers")).toBeEmpty();
  const walletScreenshot = await access(screenshots)
    .then(() =>
      fileURLToPath(
        new URL(`pool-flows-wallet-${info.project.name}.png`, screenshots),
      ),
    )
    .catch(() => info.outputPath("wallet.png"));
  await page.screenshot({ path: walletScreenshot, fullPage: true });
  await page
    .getByRole("tab", { name: "Run with your Wallet" })
    .press("ArrowLeft");
  await expect(
    page.getByRole("tab", { name: "Historical Run", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#transfer-count")).toHaveText("7772");
});

test("choosing another day completes real HTTP peers, paid pages and a dated export", async ({
  page,
}) => {
  await installWallet(page);
  await page.goto("/");
  const starts = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/runs"))
      starts.push(r.postDataJSON());
  });
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page.locator("#report-date").fill("2026-11-09");
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  for (let step = 0; step < 15; step++) {
    await expect
      .poll(
        async () =>
          (await page.locator("#notice").innerText()).startsWith(
            "Run complete",
          ) || (await page.getByRole("dialog").isVisible()),
      )
      .toBe(true);
    if ((await page.locator("#notice").innerText()).startsWith("Run complete"))
      break;
    await page.locator('#payment-dialog [value="approve"]').click();
  }
  await expect(page.locator("#notice")).toContainText("Run complete");
  await expect(page.locator("#agreement")).toBeEmpty();
  await expect(page.locator("#report-date")).toHaveValue("2026-11-09");
  await expect(page.locator("#transfer-count")).toHaveText("292");
  await expect(metric(page, "cost").locator(".bar-track:visible")).toHaveCount(
    2,
  );
  await expect(metric(page, "time").locator(".bar-track:visible")).toHaveCount(
    2,
  );
  await expect(page.locator("#testril-provenance-cost")).toHaveText(
    "$0.000000",
  );
  expect(starts).toHaveLength(1);
  expect(starts[0].window).toBe("2026-11-09");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download this run" }).click(),
  ]);
  const value = await readFile(await download.path(), "utf8"),
    run = JSON.parse(value);
  expect(run.status).toBe("done");
  expect(run.scope.window).toBe("2026-11-09");
  expect(run.scope.from_block).toBe(26373611);
  expect(run.providers.nansen.pages).toBe(3);
  expect(value).not.toMatch(/signature|PAYMENT-SIGNATURE|channelConfig/);
  const transactionCost = await reading(page, "testril", "cost").innerText();
  await expect(reading(page, "testril", "cost", "totals")).toHaveText("—");
  await page
    .getByRole("button", { name: "Run daily totals", exact: true })
    .click();
  for (let step = 0; step < 15; step++) {
    await expect
      .poll(
        async () =>
          (await page.locator("#notice").innerText()).startsWith(
            "Run complete",
          ) || (await page.getByRole("dialog").isVisible()),
      )
      .toBe(true);
    if ((await page.locator("#notice").innerText()).startsWith("Run complete"))
      break;
    await page.locator('#payment-dialog [value="approve"]').click();
  }
  await expect(
    page
      .getByRole("region", { name: "Daily totals" })
      .locator('.status[data-provider="testril"]'),
  ).toHaveText("Testril · Complete");
  await expect(reading(page, "testril", "cost")).toHaveText(transactionCost);
  const summaryCost = await reading(
    page,
    "testril",
    "cost",
    "totals",
  ).innerText();
  expect(starts.map((run) => run.method)).toEqual(["transactions", "totals"]);
  await page.reload();
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(page.locator("#report-date")).toHaveValue("2026-11-09");
  await expect(reading(page, "testril", "cost")).toHaveText(transactionCost);
  await expect(reading(page, "testril", "cost", "totals")).toHaveText(
    summaryCost,
  );
  await page.selectOption("#comparison-method", "totals");
  await expect(page.locator("#agreement")).toBeEmpty();
  await page.selectOption("#comparison-method", "transactions");
  await expect(page.locator("#agreement")).toBeEmpty();
  await page.locator("#report-date").fill("2026-11-10");
  await page.locator("#report-date").blur();
  await expect(reading(page, "testril", "time")).toHaveText("—");
  await expect(page.locator("#transfer-count")).toHaveText("—");
  await expect(reading(page, "testril", "cost", "totals")).toHaveText("—");
});

async function completeRun(page, onDialog) {
  for (let step = 0; step < 15; step++) {
    await expect
      .poll(
        async () =>
          (await page.locator("#notice").innerText()).startsWith(
            "Run complete",
          ) || (await page.getByRole("dialog").isVisible()),
      )
      .toBe(true);
    if ((await page.locator("#notice").innerText()).startsWith("Run complete"))
      return;
    await onDialog(await page.locator("#payment-summary").innerText());
    await page.locator('#payment-dialog [value="approve"]').click();
  }
}

test("the wallet button toggles between Connect and Disconnect and disconnecting resets the connection", async ({
  page,
}) => {
  await installWallet(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  const button = page.locator("#connect");
  await expect(button).toHaveText("Connect wallet");
  await expect(page.locator('[data-run-method="transactions"]')).toBeDisabled();
  await button.click();
  await expect(button).toHaveText("Disconnect wallet");
  await expect(page.locator("#notice")).toContainText("Paying wallet");
  await expect(page.locator('[data-run-method="transactions"]')).toBeEnabled();
  await button.click();
  await expect(button).toHaveText("Connect wallet");
  await expect(page.locator("#notice")).toHaveText("Wallet disconnected.");
  await expect(page.locator('[data-run-method="transactions"]')).toBeDisabled();
  expect(await page.evaluate(() => window.testRevoked)).toBe(1);
  await button.click();
  await expect(button).toHaveText("Disconnect wallet");
  await expect(page.locator('[data-run-method="transactions"]')).toBeEnabled();
});

// Runs Nansen's pages from the temporary key; the fake chain holds 0.04 in it.
async function runToLeftover(page) {
  await installWallet(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page.locator("#report-date").fill("2026-11-09");
  await page.locator("#connect").click();
  await page.getByRole("button", { name: "Run all transfers" }).click();
  await completeRun(page, async () => {});
  await expect(page.locator("#session-note")).toContainText("0.040000 USDC");
}
// The fake chain does not settle Nansen's pages; do what Base would.
const settle = (page, left) =>
  page.evaluate((left) => {
    for (const key in window.testBalances)
      if (window.testBalances[key] === 40000n)
        window.testBalances[key] = BigInt(left);
  }, left);

test("a leftover balance that was spent after the run is corrected, not offered", async ({
  page,
}) => {
  await runToLeftover(page);
  await settle(page, 0);
  await expect(page.locator("#session-return")).toBeHidden({ timeout: 15_000 });
  expect(await page.evaluate(() => window.testTransactions.length)).toBe(1);
});

test("a failed background balance read keeps the return button", async ({
  page,
}) => {
  await runToLeftover(page);
  await page.evaluate(() => {
    const { request } = window.ethereum;
    window.testFailedReads = 0;
    window.ethereum.request = (args) => {
      if (
        args.method === "eth_call" &&
        args.params[0].data.startsWith("0x70a08231")
      ) {
        window.testFailedReads++;
        return Promise.reject(new Error("RPC unavailable"));
      }
      return request.call(window.ethereum, args);
    };
  });
  await expect
    .poll(() => page.evaluate(() => window.testFailedReads), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  await expect(page.locator("#session-return")).toBeVisible();
  await expect(page.locator("#session-note")).toContainText("0.040000 USDC");
});

test("a background recheck never asks the wallet to switch networks", async ({
  page,
}) => {
  await runToLeftover(page);
  await page.evaluate(() => {
    const { request } = window.ethereum;
    let chain = "0x1";
    window.testSwitches = 0;
    window.testChainChecks = 0;
    window.ethereum.request = (args) => {
      if (args.method === "eth_chainId") {
        window.testChainChecks++;
        return chain;
      }
      if (args.method === "wallet_switchEthereumChain") {
        window.testSwitches++;
        chain = "0x2105";
        return null;
      }
      return request.call(window.ethereum, args);
    };
  });
  await expect
    .poll(() => page.evaluate(() => window.testChainChecks), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => window.testSwitches)).toBe(0);
  await expect(page.locator("#session-return")).toBeVisible();
  await page.locator("#return-session").click();
  await expect(page.locator("#notice")).toContainText(
    "returned to your wallet",
  );
  expect(await page.evaluate(() => window.testSwitches)).toBe(1);
});

test("returning an already empty key sends nothing and does not claim success", async ({
  page,
}) => {
  await runToLeftover(page);
  await page.evaluate(() => {
    for (const key in window.testBalances) window.testBalances[key] = 0n;
  });
  await page.locator("#return-session").click();
  await expect(page.locator("#notice")).toHaveText(
    "Nothing is left in the temporary key.",
  );
  await expect(page.locator("#notice a")).toHaveCount(0);
  await expect(page.locator("#session-return")).toBeHidden();
  expect(await page.evaluate(() => window.testTransactions.length)).toBe(1);
});

test("a reverted return shows failure with its transaction link and keeps the button", async ({
  page,
}) => {
  await runToLeftover(page);
  await page.evaluate(() => {
    window.testReceipt = { status: "0x0" };
  });
  await page.locator("#return-session").click();
  await expect(page.locator("#notice")).toContainText(
    "The return transaction failed.",
  );
  await expect(page.locator("#notice")).not.toContainText("returned");
  await expect(page.locator("#notice a")).toHaveAttribute(
    "href",
    `https://basescan.org/tx/0x${"11".repeat(32)}`,
  );
});

test("a rejected return shows failure without a link", async ({ page }) => {
  await runToLeftover(page);
  await page.evaluate(() => {
    const { request } = window.ethereum;
    window.ethereum.request = (args) =>
      args.method === "eth_sendTransaction" && window.testTransactions.length
        ? Promise.reject(new Error("User rejected the request."))
        : request.call(window.ethereum, args);
  });
  await page.locator("#return-session").click();
  await expect(page.locator("#notice")).toContainText("Could not return");
  await expect(page.locator("#notice a")).toHaveCount(0);
  await expect(page.locator("#session-return")).toBeVisible();
});

test("Nansen pages need one funding approval, then the unspent USDC is returned", async ({
  page,
}) => {
  await installWallet(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page.locator("#report-date").fill("2026-11-09");
  await page.locator("#connect").click();
  await page.getByRole("button", { name: "Run all transfers" }).click();
  const summaries = [];
  await completeRun(page, async (summary) => {
    summaries.push(summary);
    if (summary.startsWith("Nansen"))
      await expect(page.locator("#payment-warning")).toBeHidden();
    await expect(page.locator('#payment-dialog [value="approve"]')).toHaveText(
      summary.startsWith("Nansen") ? "Fund and continue" : "Approve and sign",
    );
  });
  const nansen = summaries.filter((v) => v.startsWith("Nansen"));
  expect(nansen).toEqual([
    "Nansen: retrieve up to 4 pages · up to 0.040000 USDC in service charges.",
  ]);
  expect(summaries.length).toBeGreaterThan(1);
  // The wallet signed only Testril's purchases; Nansen's three pages used the key.
  const types = await page.evaluate(() => window.testTypes);
  expect(types.length).toBeGreaterThan(0);
  expect(types).not.toContain("TransferWithAuthorization");
  expect(await page.evaluate(() => window.testTransactions.length)).toBe(1);
  await expect(page.locator("#payment-evidence")).toContainText(
    "paid from the temporary key",
  );
  await expect(page.locator("#session-return")).toBeVisible();
  // The fake chain does not settle Nansen's pages; do what Base would: the
  // three pages cost 0.03 of the 0.04 funded. Reconnecting rechecks the key.
  await expect(page.locator("#session-note")).toContainText("0.040000 USDC");
  await settle(page, 10000n);
  await page.locator("#connect").click();
  await page.locator("#connect").click();
  await expect(page.locator("#session-note")).toContainText("0.010000 USDC");
  await page.locator("#return-session").click();
  await expect(page.locator("#session-return")).toBeHidden();
  await expect(page.locator("#notice")).toContainText(
    "0.010000 USDC returned to your wallet.",
  );
  await expect(page.locator("#notice a")).toHaveAttribute(
    "href",
    `https://basescan.org/tx/0x${"11".repeat(32)}`,
  );
  expect(await page.evaluate(() => window.testTransactions.length)).toBe(2);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download this run" }).click(),
  ]);
  expect(await readFile(await download.path(), "utf8")).not.toMatch(
    /privateKey|signature/,
  );
});

test("if funding the temporary key fails, each Nansen page is approved in the wallet with a plain-language note", async ({
  page,
}) => {
  await installWallet(page, { rejectSend: true });
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page.locator("#report-date").fill("2026-11-09");
  await page.locator("#connect").click();
  await page.getByRole("button", { name: "Run all transfers" }).click();
  let pages = 0;
  await completeRun(page, async (summary) => {
    const nansenPage = summary.startsWith("Nansen: retrieve one");
    pages += nansenPage ? 1 : 0;
    const warning = page.locator("#payment-warning");
    if (nansenPage) {
      await expect(warning).toBeVisible();
      await expect(warning).toContainText(
        "Your wallet may warn about a “high-risk approval”. This is a one-time payment of an exact USDC amount to Nansen, not an allowance. Check the recipient, amount and expiry.",
      );
    } else if (summary.startsWith("Testril"))
      await expect(warning).toBeHidden();
  });
  expect(pages).toBe(3);
});

test("invalid days and a failed day lookup cannot reach wallet signing", async ({
  page,
}) => {
  await installWallet(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page.locator("#report-date").fill("2099-01-01");
  await page.locator("#report-date").blur();
  await expect(page.locator("#run")).toBeDisabled();
  await expect(page.locator('[data-run-method="totals"]')).toBeDisabled();
  await page.locator("#report-date").fill("2026-11-09");
  await page.locator("#report-date").blur();
  await page.route("**/api/runs", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        code: "SCOPE_UNAVAILABLE",
        error: "private node details",
      }),
    }),
  );
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await expect(page.locator("#notice")).toContainText(
    "No data purchases were submitted",
  );
  await expect(page.locator("#notice")).not.toContainText(
    "private node details",
  );
  expect(await page.evaluate(() => window.testSignatures)).toBe(0);
});

test("daily totals use separate summaries, preserve the historical ledger and export source provenance", async ({
  page,
}, info) => {
  await installWallet(page);
  await page.goto("/");
  await expect(page.locator("#transfer-count")).toHaveText("7772");
  await page.selectOption("#comparison-method", "totals");
  await page.getByText("Counterparty totals", { exact: true }).click();
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(reading(page, "testril", "cost")).toHaveText("—");
  await page.locator("#report-date").fill("2026-11-09");
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run daily totals", exact: true })
    .click();
  for (let step = 0; step < 15; step++) {
    await expect
      .poll(
        async () =>
          (await page.locator("#notice").innerText()).startsWith(
            "Run complete",
          ) || (await page.getByRole("dialog").isVisible()),
      )
      .toBe(true);
    if ((await page.locator("#notice").innerText()).startsWith("Run complete"))
      break;
    await expect(page.locator("#comparison-method")).toBeDisabled();
    await page.locator('#payment-dialog [value="approve"]').click();
  }
  await expect(page.locator("#notice")).toContainText("Run complete");
  await expect(page.locator("#agreement")).toBeEmpty();
  await expect(page.locator("#transfer-count")).toHaveText("292");
  await page.getByText("Counterparty totals", { exact: true }).click();
  await expect(page.locator("#transfers tr")).toHaveCount(93);
  await expect(page.locator("#ledger-head")).toContainText("USDC received");
  await page.screenshot({
    path: info.outputPath("daily-totals.png"),
    fullPage: true,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download this run" }).click(),
  ]);
  const run = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(run.method).toBe("totals");
  expect(run.providers.nansen.pages).toBe(1);
  expect(run.providers.testril.sourceProvenance.computation.id).toBe(
    "erc20.wallet_transfers",
  );
  await page.getByRole("tab", { name: "Historical Run", exact: true }).click();
  await page.selectOption("#comparison-method", "transactions");
  await expect(page.locator("#transfer-count")).toHaveText("7772");
  await expect(page.locator("#agreement")).toBeEmpty();
});
test("cancel stops without signing, and missing wallets are explained", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await expect(page.locator("#notice")).toContainText("wallet extension");
  await installWallet(page);
  await page.reload();
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await page.getByRole("button", { name: "Cancel run" }).click();
  await expect(page.locator("#notice")).toContainText("Run cancelled");
  expect(await page.evaluate(() => window.testSignatures)).toBe(0);
});

test("a lost paid browser response stops and preserves the known confirmation", async ({
  page,
}) => {
  await installWallet(page);
  let lost = false;
  await page.route("**/api/runs/**/step", async (route) => {
    if (!lost && route.request().postDataJSON()?.payment) {
      lost = true;
      await route.fetch();
      await route.abort();
    } else await route.continue();
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await page.locator('#payment-dialog [value="approve"]').click();
  await expect(page.locator("#notice")).toContainText("could not finish");
  const saved = await page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("testril-pool-flows", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("runs");
        const get = tx.objectStore("runs").get("transactions");
        tx.oncomplete = () => {
          db.close();
          resolve(get.result);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
  expect(saved.status).toBe("stopped");
  expect(saved.providers.testril.payments[0].confirmed).toBe(true);
  expect(saved.pending).toBeNull();
  const signatures = await page.evaluate(() => window.testSignatures);
  await page.reload();
  expect(await page.evaluate(() => window.testSignatures)).toBe(0);
  expect(signatures).toBeGreaterThan(0);
});

test("hosted failures retain a safe request reference without exposing arbitrary provider text", async ({
  page,
}) => {
  await installWallet(page);
  const ref = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  await page.route("**/api/runs/*/step", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: "secret provider payload",
        code: "PROVIDER_UNAVAILABLE",
        ref,
      }),
    }),
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await expect(page.locator("#notice")).toContainText(ref);
  await expect(page.locator("#notice")).not.toContainText(
    "secret provider payload",
  );
});

test("a rejected signed payment shows its reason and keeps payment-check guidance", async ({
  page,
}) => {
  await installWallet(page);
  const ref = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  await page.route("**/api/runs/**/step", async (route) => {
    if (route.request().postDataJSON()?.payment) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: "secret provider payload",
          code: "PAYMENT_QUOTE_EXPIRED",
          ref,
        }),
      });
    } else await route.continue();
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await page.locator('#payment-dialog [value="approve"]').click();
  await expect(page.locator("#notice")).toContainText(
    "The payment quote expired.",
  );
  await expect(page.locator("#notice")).toContainText(
    "Check any submitted payment before another run.",
  );
  await expect(page.locator("#notice")).toContainText(ref);
  await expect(page.locator("#notice")).not.toContainText(
    "secret provider payload",
  );
  await expect(page.locator("#notice")).not.toContainText(
    "The request could not finish.",
  );
});

const readJournal = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("testril-pool-flows", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("runs");
          const all = tx.objectStore("runs").getAll();
          tx.oncomplete = () => {
            db.close();
            resolve(all.result);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );

const seedJournal = (page, runs) =>
  page.addInitScript(
    (values) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("testril-pool-flows", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("runs", { keyPath: "method" });
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("runs", "readwrite");
          for (const value of values) tx.objectStore("runs").put(value);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    runs,
  );

async function interruptedRun(method = "transactions") {
  const run = JSON.parse(
    await readFile(
      new URL("../recordings/day-2026-12-16.json", import.meta.url),
      "utf8",
    ),
  );
  return Object.assign(run, {
    kind: "live",
    method,
    status: "stopped",
    id: "cb7f5ee1-3335-4347-a766-46999e0a814c",
    error:
      "The request could not finish. Check any submitted payment before another run. Reference: cb7f5ee1-3335-4347-a766-46999e0a814c.",
    pending: {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      provider: "nansen",
      action: "read",
    },
  });
}

test("an old failed run with an unresolved purchase is not shown on a fresh visit and does not block a new run", async ({
  page,
}) => {
  await installWallet(page);
  await seedJournal(page, [await interruptedRun()]);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(page.locator("#recovery")).toBeHidden();
  await expect(page.locator("#notice")).toBeEmpty();
  await expect(page.locator("#notice")).not.toContainText("cb7f5ee1");
  await expect(reading(page, "testril", "cost")).toHaveText("—");
  await expect(reading(page, "testril", "time")).toHaveText("—");
  await expect(page.locator("#transfer-count")).toHaveText("—");
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await expect(page.locator("#run")).toBeEnabled();
  await expect(page.locator('[data-run-method="totals"]')).toBeEnabled();
  await expect(page.locator("#report-date")).toBeEnabled();
  expect((await readJournal(page)).every((run) => !run.pending)).toBe(true);
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  for (let step = 0; step < 15; step++) {
    await expect
      .poll(
        async () =>
          (await page.locator("#notice").innerText()).startsWith(
            "Run complete",
          ) || (await page.getByRole("dialog").isVisible()),
      )
      .toBe(true);
    if ((await page.locator("#notice").innerText()).startsWith("Run complete"))
      break;
    await page.locator('#payment-dialog [value="approve"]').click();
  }
  await expect(page.locator("#notice")).toContainText("Run complete");
  await expect(page.locator("#notice")).not.toContainText("unresolved");
  const saved = await readJournal(page);
  expect(saved.find((run) => run.method === "transactions").status).toBe(
    "done",
  );
});

test("an old interrupted run without a pending purchase is not shown on a fresh visit", async ({
  page,
}) => {
  const old = { ...(await interruptedRun()), status: "running", pending: null };
  await seedJournal(page, [old]);
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(page.locator("#recovery")).toBeHidden();
  await expect(page.locator("#notice")).toBeEmpty();
  await expect(page.locator("#notice")).not.toContainText("interrupted");
  await expect(reading(page, "testril", "cost")).toHaveText("—");
  await expect(page.locator("#transfer-count")).toHaveText("—");
});

test("an old hourly unfinished run in the legacy journal is not shown and is not migrated", async ({
  page,
}) => {
  const old = JSON.parse(
    await readFile(
      new URL("../recordings/hour-12.json", import.meta.url),
      "utf8",
    ),
  );
  Object.assign(old, {
    kind: "live",
    status: "stopped",
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    pending: {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      provider: "testril",
      action: "read",
    },
  });
  await page.addInitScript(
    (value) =>
      localStorage.setItem(
        "testril-wallet-statement:last-run",
        JSON.stringify(value),
      ),
    old,
  );
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url());
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await expect(page.locator("#recovery")).toBeHidden();
  await expect(page.locator("#notice")).toBeEmpty();
  await expect(page.locator("#report-date")).toBeEnabled();
  await expect(page.locator("#archived-window")).toBeEmpty();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("testril-wallet-statement:last-run"),
    ),
  ).toBeNull();
  expect((await readJournal(page)).some((run) => run.pending)).toBe(false);
  expect(posts).toEqual([]);
});

test("a failed run stays visible during the visit, and discarding a stuck attempt needs a confirmation", async ({
  page,
}) => {
  await installWallet(page);
  await page.route("**/api/runs/**/step", async (route) => {
    if (route.request().postDataJSON()?.payment) {
      await route.fetch();
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "unavailable" }),
      });
    } else await route.continue();
  });
  await page.route(/\/api\/runs\/[^/]+$/, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "unavailable" }),
    }),
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Run all transfers", exact: true })
    .click();
  await page.locator('#payment-dialog [value="approve"]').click();
  await expect(page.locator("#notice")).toContainText("could not finish");
  await expect(page.locator("#recovery")).toBeVisible();
  await expect(page.locator("#run")).toBeDisabled();
  const messages = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    return messages.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  const discard = page.getByRole("button", { name: "Discard this attempt" });
  await discard.click();
  await expect(page.locator("#recovery")).toBeVisible();
  await discard.click();
  await expect(page.locator("#recovery")).toBeHidden();
  expect(messages).toHaveLength(2);
  expect(messages[0]).toMatch(/Check your wallet/);
  await expect(page.locator("#report-date")).toBeEnabled();
  await expect(page.locator("#notice")).toContainText("Attempt discarded");
});

test("unavailable browser journals block both methods without a purchase", async ({
  page,
}) => {
  await installWallet(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new Error("Storage unavailable");
      },
    });
  });
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url());
  });
  await page.goto("/");
  await expect(reading(page, "testril", "cost")).toHaveText("$0.000349");
  await page.getByRole("tab", { name: "Run with your Wallet" }).click();
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await expect(page.locator("#run")).toBeDisabled();
  await expect(page.locator('[data-run-method="totals"]')).toBeDisabled();
  expect(posts).toEqual([]);
  expect(await page.evaluate(() => window.testSignatures)).toBe(0);
});

test("both methods keep read-only comparisons when earlier preparation is unknown", async ({
  page,
}) => {
  for (const [file, run] of [
    ["day", day],
    ["totals", totals],
  ]) {
    const reused = structuredClone(run);
    reused.providers.testril.payments =
      reused.providers.testril.payments.filter(
        (payment) => payment.phase !== "preparation",
      );
    await page.route(`**/recordings/${file}-2026-12-16.json`, (route) =>
      route.fulfill({ json: reused }),
    );
  }
  await page.goto("/");
  for (const [method, ratio] of [
    ["transfers", "2149×"],
    ["totals", "2381×"],
  ]) {
    await expect(relative(page, "nansen", "cost", method)).toHaveText(
      `${ratio} Testril's cost`,
    );
    const readWrite = metric(page, "read-write", method);
    await expect(readWrite.locator("strong")).toHaveText(["—", "—"]);
    await expect(readWrite.locator(".relative")).toBeEmpty();
    await expect(
      readWrite.getByText("Unavailable · Earlier preparation cost unknown."),
    ).toBeVisible();
  }
  await page.getByText("Full costs & times", { exact: true }).click();
  await expect(page.locator("#testril-preparation-cost")).toHaveText("Unknown");
});

test("a missing summary recording is explicit and preserves the transaction benchmark", async ({
  page,
}) => {
  await page.route("**/recordings/totals-2026-12-16.json", (route) =>
    route.fulfill({ contentType: "application/json", body: "null" }),
  );
  await page.goto("/");
  await expect(reading(page, "testril", "cost")).toHaveText("$0.000349");
  await expect(
    page
      .getByRole("region", { name: "Daily totals" })
      .locator('.status[data-provider="testril"]'),
  ).toHaveText("Testril · Not recorded");
  await expect(reading(page, "nansen", "cost", "totals")).toHaveText("—");
  await page.selectOption("#comparison-method", "totals");
  await expect(page.locator("#agreement")).toContainText(
    "No recording for this method",
  );
  await expect(reading(page, "testril", "cost")).toHaveText("$0.000349");
});
