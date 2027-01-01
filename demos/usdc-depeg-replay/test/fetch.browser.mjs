import { expect, test } from "@playwright/test";
import { hashDomain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { asset } from "../src/payments.mjs";

const account = privateKeyToAccount(`0x${"0".repeat(63)}1`);
const runButton = (page) =>
  page.getByRole("button", { name: "Run it with my wallet" });

const recordedTab = (page) => page.getByRole("tab", { name: "Historical Run" });
const walletTab = (page) =>
  page.getByRole("tab", { name: "Run with your Wallet" });

async function openWallet(page) {
  await walletTab(page).click();
  await expect(walletTab(page)).toHaveAttribute("aria-selected", "true");
}

const visibleWords = () =>
  document.body.innerText
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

async function expectCostsTable(page) {
  const costs = page.locator(".costs");
  await expect(costs.getByRole("table", { name: "Costs" })).toBeVisible();
  await expect(costs.locator("thead th[scope=col]")).toHaveText([
    "Approach",
    "Fees",
    "Effort",
    "Catch",
  ]);
  const rows = costs.locator("#cost-rows tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.locator("th[scope=row]")).toHaveText([
    "Testril",
    "Ormi Subgraphs",
    "Dune",
    "Archive RPC",
  ]);
  await expect(costs).toContainText(
    "Before paying Testril, the agent gets an itemized quote with the exact USDC amount, and it pays only that.",
  );
  await expect(rows.nth(0).locator("td").last()).toHaveText("None");
  await expect(rows.nth(2).locator("td").first()).toHaveText(
    "$85/mo (Analyst)",
  );
  await expect(rows.nth(3).locator("td").first()).toHaveText(
    "Alchemy $0.50/1M CUs (Pay-go); QuickNode $49/mo (Build)",
  );
  await expect(costs).not.toContainText("This recorded run paid");
  await expect(costs).not.toContainText("Runs with your wallet");
  await expect(rows.nth(1).locator("td").first()).toHaveText(
    "$25-75/mo per subgraph",
  );
  expect(await costs.textContent()).not.toMatch(/gateway/i);
  expect(await costs.textContent()).toContain(
    "Ormi pricing: $25 on The Graph Network, $75 Production, per subgraph/month",
  );
  await expect(page.locator("body")).not.toContainText("$X.XX");
  await expect(page.locator("#cost-sources")).not.toHaveAttribute("open");
}

async function screenshot(page, name, fullPage) {
  if (!process.env.DEPEG_SCREENSHOTS) return;
  await page.evaluate(() => {
    document.activeElement?.blur();
    scrollTo(0, 0);
  });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({
    path: `${process.env.DEPEG_SCREENSHOTS}/${name}.png`,
    scale: "css",
    fullPage,
  });
}

async function installWallet(page, cancel) {
  await page.exposeFunction("signTestData", (data) =>
    account.signTypedData(data),
  );
  const domain = hashDomain({
    domain: {
      name: "USDC",
      version: "2",
      chainId: 8453,
      verifyingContract: asset,
    },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
    },
  });
  await page.addInitScript(
    ({ address, cancel, domain }) => {
      window.walletSignatures = 0;
      window.chainSwitches = 0;
      window.ethereum = {
        async request({ method, params }) {
          if (cancel === method)
            throw Object.assign(new Error("User declined"), { code: 4001 });
          if (["eth_requestAccounts", "eth_accounts"].includes(method))
            return [address];
          if (method === "eth_chainId") return "0x2105";
          if (method === "wallet_switchEthereumChain") window.chainSwitches++;
          if (method === "eth_call") return domain;
          if (method === "eth_getCode") return "0x6000";
          if (method === "eth_signTypedData_v4") {
            const signed = await window.signTestData(JSON.parse(params[1]));
            window.walletSignatures++;
            return signed;
          }
          throw new Error(`Unexpected wallet request ${method}`);
        },
      };
    },
    { address: account.address, cancel, domain },
  );
}

test("recording renders without a wallet, fits the viewport and keeps the page short", async ({
  page,
}, info) => {
  let mcp = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/mcp")) mcp++;
  });
  await page.goto("/");
  await expect(page).toHaveTitle("Market Event Replay · Testril demos");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Market Event Replay",
  );
  await expect(page.locator("#demo-subtitle")).toHaveText(
    "The USDC depeg, March 2023",
  );
  await expect(recordedTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(walletTab(page)).toHaveAttribute("tabindex", "-1");
  await expect(
    page.getByRole("tabpanel", { name: "Historical Run" }),
  ).toBeVisible();
  await expectCostsTable(page);
  await expect(page.locator("#chart-note")).toHaveText(
    "Top line: hourly Chainlink USDC/USD price. Bars below: hourly net USDC burned (above zero) or minted (below zero).",
  );
  await expect(page.locator("#chart-answer")).toHaveText(
    "The price bottomed at $0.8833 on 11 March (UTC). Burns surged before the drop, slowed over the weekend, and surged again on 13 March once the price was near $1.",
  );
  await expect(page.locator("#method")).toHaveText(
    "An agent did this with Testril. It took three queries and cost $0.013 in total, with no API key, account, subscription or custom indexer.",
  );
  await expect(page.locator("#testril-fees")).toHaveText("$0.013");
  await expect(page.locator("#headline")).toContainText("$0.8833");
  await expect(page.locator("#headline")).toContainText("$6.20B");
  await expect(page.locator("#headline")).toContainText("$1.67B");
  await expect(page.locator("body")).not.toContainText(
    /fixture|\bsample|\bpending\b|\best\.|finalized|modelled|\bup to\b|\bquick\b|\bcheap\b/i,
  );
  await expect(page.getByRole("heading", { name: "Costs" })).toBeVisible();
  await expect(runButton(page)).toBeHidden();
  await expect(page.locator("#cost")).toBeHidden();
  await expect(page.locator("#headline > div")).toHaveCount(4);
  await expect(page.locator("#timeline svg")).toBeVisible();
  await expect(page.locator("details[open], input")).toHaveCount(0);
  const background = page.locator("#background");
  await expect(background.locator("summary")).toBeVisible();
  await expect(
    page.locator("summary").filter({ hasText: "Spending limits" }),
  ).toHaveCount(0);
  await expect(background.locator("p").first()).toBeHidden();
  await expect(page.locator("#burner-details")).toContainText(
    "the biggest burning addresses are Circle's own addresses",
    { useInnerText: false },
  );
  const result = await page.evaluate(() => ({
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    chartHeight: document.querySelector("#timeline svg").getBoundingClientRect()
      .height,
  }));
  const historicalWords = await page.evaluate(visibleWords);
  expect(historicalWords).toBeLessThanOrEqual(300);
  expect(result.pageWidth).toBe(result.width);
  expect(result.chartHeight).toBeGreaterThan(220);
  expect(mcp).toBe(0);
  const desktop = info.project.name === "desktop";
  expect(page.viewportSize()).toEqual(
    desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
  );
  console.info(
    `${info.project.name} Historical Run: ${historicalWords} visible words at ${result.width}px`,
  );
  if (desktop) {
    const layout = await page.evaluate(() => ({
      top: scrollY,
      wordmark: document.querySelector(".masthead img").getBoundingClientRect()
        .top,
    }));
    expect(layout.top).toBe(0);
    expect(layout.wordmark).toBeGreaterThan(0);
  }
  await screenshot(page, `${info.project.name}-v3`, !desktop);

  await recordedTab(page).focus();
  await recordedTab(page).press("ArrowRight");
  await expect(walletTab(page)).toBeFocused();
  await expect(walletTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tabpanel", { name: "Run with your Wallet" }),
  ).toBeVisible();
  await expect(page.locator("#report")).toBeHidden();
  await expect(runButton(page)).toBeVisible();
  await expect(page.locator("#cost")).toBeHidden();
  await expect(page.locator("#costs")).toBeHidden();
  await expect(page.locator("body")).not.toContainText(/spending cap/i);
  const walletWords = await page.evaluate(visibleWords);
  expect(walletWords).toBeLessThanOrEqual(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    result.width,
  );
  expect(mcp).toBe(0);
  console.info(
    `${info.project.name} Run with your Wallet: ${walletWords} visible words at ${result.width}px`,
  );
  await screenshot(page, `wallet-tab-${info.project.name}-v3`, !desktop);
  await walletTab(page).press("Home");
  await expect(recordedTab(page)).toBeFocused();
  await expect(page.locator("#timeline svg")).toBeVisible();

  await background.locator("summary").click();
  await expect(background).toHaveJSProperty("open", true);
  await expect(background).toContainText("erc20.token_supply");
  await expect(background).toContainText("erc20.wallet_counterparties");
  await expect(background).toContainText("aggregator.latest_answer");
  await expect(background).toContainText("cross-check");
  await screenshot(page, `background-${info.project.name}-v3`, true);
});

test("one wallet signature shows a checked live result in the shared panel", async ({
  page,
}, info) => {
  await installWallet(page);
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.locator("#cost")).toContainText("Live run");
  await expect(page.locator("#cost")).not.toContainText(/spending cap/i);
  await expect(page.locator("#costs")).toBeVisible();
  const fees = await page.locator("#testril-fees").textContent();
  expect(fees).toMatch(/^\$\d+\.\d{2,6}$/);
  expect(await page.locator("#cost").textContent()).toContain(`${fees} paid`);
  await expect(page.locator("#testril-fees")).not.toHaveText("$0.013");
  await expect(page.locator("#historical-cost-note")).toBeHidden();
  await expect(
    page.locator("#source-links li[data-historical]"),
  ).toHaveJSProperty("hidden", true);
  await expect(page.locator("#burners tr")).not.toHaveCount(0);
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(300);
  console.info(
    `${info.project.name} completed wallet run: ${words} visible words`,
  );
  await recordedTab(page).click();
  await expect(page.locator("#cost-rows")).toBeVisible();
  await expect(page.locator("#testril-fees")).toHaveText("$0.013");
  await expect(page.locator("#costs")).toBeVisible();
  await expect(page.locator("#historical-cost-note")).toHaveJSProperty(
    "hidden",
    false,
  );
  await expect(
    page.locator("#source-links li[data-historical]"),
  ).toHaveJSProperty("hidden", false);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    "recordings/historical-run.json",
  );
  await openWallet(page);
  await expect(page.locator("#timeline svg")).toBeVisible();
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
});

test("the wallet tab hides costs until the run has finished", async ({
  page,
}) => {
  await installWallet(page);
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route("**/mcp", async (route) => {
    await gate;
    return route.continue();
  });
  await page.goto("/");
  await openWallet(page);
  await expect(page.locator("#costs")).toBeHidden();
  await expect(page.locator("#cost")).toBeHidden();
  await runButton(page).click();
  await expect(page.locator("#fetch-status")).toBeVisible();
  await expect(page.locator("#costs")).toBeHidden();
  await expect(page.locator("#cost")).toBeHidden();
  await expect(page.locator("body")).not.toContainText(/spending cap/i);
  release();
  await expect(page.locator("#cost")).toContainText("Live run");
  await expect(page.locator("#costs")).toBeVisible();
});

for (const [field, value] of [
  ["amount", "250001"],
  ["network", "eip155:1"],
  ["asset", "0x0000000000000000000000000000000000000001"],
  ["payTo", "0x0000000000000000000000000000000000000002"],
]) {
  test(`refuses ${field} before signatures or paid requests`, async ({
    page,
  }) => {
    await installWallet(page);
    let paid = 0;
    await page.route("**/mcp", async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      if (request.postDataJSON()?.params?._meta?.["x402/payment"]) paid++;
      const response = await route.fetch();
      if (request.postDataJSON()?.params?.name !== "read")
        return route.fulfill({ response });
      const json = await response.json();
      json.result.structuredContent.accepts[0][field] = value;
      return route.fulfill({ response, json });
    });
    await page.goto("/");
    await openWallet(page);
    await runButton(page).click();
    await expect(page.getByRole("status")).toContainText(
      field === "amount" ? "needs to re-index" : "Unsupported payment terms",
    );
    expect(
      await page.evaluate(() => [
        window.walletSignatures,
        window.chainSwitches,
      ]),
    ).toEqual([0, 0]);
    expect(paid).toBe(0);
  });
}

test("checks a saved intent after reload and blocks signing until discard", async ({
  page,
}) => {
  await installWallet(page);
  let paid = 0;
  await page.route("**/mcp", async (route) => {
    if (
      route.request().method() !== "POST" ||
      !route.request().postDataJSON()?.params?._meta?.["x402/payment"]
    )
      return route.continue();
    paid++;
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("testril:usdc-depeg-replay:journal")),
    );
    expect(saved.pending).toMatchObject({
      operation: "read",
      deposit: "250000",
    });
    // The upstream can settle even when the signed request's answer is lost.
    await route.fetch();
    await route.abort();
  });
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.getByRole("status")).toContainText(
    "Payment status is unknown",
  );
  expect(paid).toBe(1);
  await page.reload();
  await expect(recordedTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#timeline svg")).toBeVisible();
  await openWallet(page);
  await expect(page.getByRole("status")).toContainText(
    "Payment status is unknown",
  );
  await expect(runButton(page)).toBeDisabled();
  expect(await page.evaluate(() => window.walletSignatures)).toBe(0);
  expect(paid).toBe(1);
  await page.getByRole("button", { name: "Discard this attempt" }).click();
  await expect(runButton(page)).toBeEnabled();
  await expect(page.getByRole("status")).toContainText("Attempt discarded");
});

test("wallet cancellation spends nothing", async ({ page }) => {
  await installWallet(page, "eth_requestAccounts");
  let mcp = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/mcp")) mcp++;
  });
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.getByRole("status")).toHaveText(
    "Wallet request cancelled.",
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(0);
  expect(mcp).toBe(0);
});

test("declining the deposit signs nothing and forwards no payment", async ({
  page,
}) => {
  await installWallet(page, "eth_signTypedData_v4");
  const payments = [];
  page.on("request", (request) => {
    if (
      request.url().endsWith("/mcp") &&
      request.method() === "POST" &&
      request.postDataJSON()?.params?._meta?.["x402/payment"]
    )
      payments.push(request);
  });
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.getByRole("status")).toHaveText(
    "Wallet request cancelled.",
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(0);
  expect(payments).toHaveLength(0);
  await expect(runButton(page)).toBeEnabled();
});

const withSpentAtoms = (page, spentAtoms) =>
  page.route("**/recordings/historical-run.json", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    delete json.spentAtoms;
    return route.fulfill({
      response,
      json: spentAtoms === undefined ? json : { ...json, spentAtoms },
    });
  });

test("the real recording shows its cost to three decimals everywhere", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#testril-fees")).toHaveText("$0.013");
  await expect(page.locator("#method-amount")).toHaveText("$0.013");
});

test("the script renders what the static page already shows", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/")).text();
  const fromHtml = (name) =>
    html.match(
      new RegExp(`<!--static:${name}-->(.*?)<!--/static:${name}-->`),
    )[1];
  await page.goto("/");
  await expect(page.locator("#chart-note")).toBeVisible();
  expect(await page.locator("#headline").innerHTML()).toBe(
    fromHtml("headline"),
  );
  expect(await page.locator("#burners").innerHTML()).toBe(fromHtml("burners"));
  expect(await page.locator("#checks").innerHTML()).toBe(fromHtml("checks"));
  expect(await page.locator("#checks-summary").textContent()).toBe(
    fromHtml("checksSummary"),
  );
});

for (const [spentAtoms, shown] of [
  ["12868", "$0.013"],
  ["30200", "$0.03"],
  ["999", "$0.000999"],
  ["1000", "$0.001"],
  ["12", "$0.000012"],
  ["30000", "$0.03"],
  ["110000", "$0.11"],
  ["1234567", "$1.235"],
  ["0", "$0.00"],
]) {
  test(`a recording with spentAtoms ${spentAtoms} shows ${shown} in the Testril fees cell`, async ({
    page,
  }) => {
    await withSpentAtoms(page, spentAtoms);
    await page.goto("/");
    await expect(page.locator("#testril-fees")).toHaveText(shown);
    await expect(page.locator("#cost-rows")).not.toContainText("est.");
    await expect(page.locator("#method-amount")).toHaveText(shown);
    await expect(page.locator("body")).not.toContainText("$X.XX");
  });
}

for (const spentAtoms of [null, "abc", "-1", 1.5, 30200, { toString: null }]) {
  test(`a recording with spentAtoms ${JSON.stringify(spentAtoms)} shows no cost`, async ({
    page,
  }) => {
    await withSpentAtoms(page, spentAtoms);
    await page.goto("/");
    await expect(page.locator("#testril-fees")).toHaveText("Quoted per query");
    await expect(page.locator("#method-cost")).toBeHidden();
    await expect(page.locator("#method")).toHaveText(
      "An agent did this with Testril. It took three queries, with no API key, account, subscription or custom indexer.",
      { useInnerText: true },
    );
    await expect(page.locator("#recorded-error")).toBeHidden();
    await expect(page.locator("#timeline svg")).toBeVisible();
  });
}

test("a malformed recording shows an error and leaves the wallet button usable", async ({
  page,
}) => {
  await installWallet(page);
  await page.route("**/recordings/historical-run.json", (route) =>
    route.fulfill({ json: {} }),
  );
  await page.goto("/");
  await expect(page.locator("#recorded-error")).toBeVisible();
  await expect(page.locator("#report")).toBeHidden();
  await openWallet(page);
  await expect(runButton(page)).toBeEnabled();
});
