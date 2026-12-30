import { readFile } from "node:fs/promises";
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

async function screenshot(page, name, fullPage) {
  if (!process.env.BYBIT_SCREENSHOTS) return;
  await page.evaluate(() => {
    document.activeElement?.blur();
    scrollTo(0, 0);
  });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({
    path: `${process.env.BYBIT_SCREENSHOTS}/${name}.png`,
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

const fixtureRecording = JSON.parse(
  await readFile(new URL("./fixture-recording.json", import.meta.url), "utf8"),
);
async function serveFixture(page) {
  await page.route("**/recordings/historical-run.json", (route) =>
    route.fulfill({ json: fixtureRecording }),
  );
}

test("the pending fixture renders, scrubs and cites its sources without a wallet", async ({
  page,
}, info) => {
  await serveFixture(page);
  let mcp = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/mcp")) mcp++;
  });
  await page.goto("/");
  await expect(recordedTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(walletTab(page)).toHaveAttribute("tabindex", "-1");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Bybit hack trail (Feb 2025)",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Where did the stolen funds go?" }),
  ).toBeVisible();
  await expect(page.locator("#pending-notice")).toContainText(
    "Recorded run pending",
  );
  await expect(page.locator("#pending-notice")).toContainText(
    "awaits approval",
  );
  await expect(page.locator("#pending-notice")).toContainText(
    "placeholder fixture data",
  );
  await expect(page.locator("#answer p")).toHaveCount(2);
  await expect(page.locator("#answer p").first()).toContainText(
    "Bybit: Cold Wallet 1 sent 1,000 stETH, 100 mETH and 200 cmETH to Bybit Exploiter 1.",
  );
  await expect(page.locator("#answer")).toHaveClass(/placeholder/);
  await expect(page.locator("#recorded-cost")).toBeHidden();
  await expect(page.locator("#cost-rows tr")).toHaveCount(4);
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    "Testril$0.33 (est.)Minutes, two MCP query types across six wallets",
  );
  await expect(page.locator("#cost-rows")).toContainText(
    "$25-75/mo per subgraph",
  );
  await expect(page.locator("#scope-note")).toContainText(
    "about 401,346 ETH, against 90,375 stETH, 8,000 mETH and 15,000 cmETH",
  );
  await expect(page.locator("#scope-note a")).toHaveAttribute(
    "href",
    "https://www.certik.com/skynet-report/bybit-incident-technical-analysis",
  );
  const sources = page.locator("#cost-sources");
  await expect(sources.locator("li").first()).toBeHidden();
  await sources.locator("summary").click();
  await expect(sources).toContainText("published prices on 30 Dec 2026");
  await expect(
    sources.locator("a[href='https://dune.com/pricing']"),
  ).toBeVisible();
  await sources.locator("summary").click();
  await expect(page.locator("body")).toContainText(
    "Before paying, the agent gets an itemized quote with the exact USDC amount, and it pays only that.",
  );
  await expect(page.locator("body")).toContainText("$0.50 spending cap");
  await expect(runButton(page)).toBeHidden();
  await expect(page.locator("#flow svg")).toBeVisible();
  await expect(page.locator("#balances svg")).toBeVisible();
  await expect(page.locator("details[open]")).toHaveCount(0);
  const background = page.locator("#background");
  await expect(background.locator("p").first()).toBeHidden();
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(380);
  const result = await page.evaluate(() => ({
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(result.pageWidth).toBe(result.width);
  expect(mcp).toBe(0);
  const desktop = info.project.name === "desktop";
  expect(page.viewportSize()).toEqual(
    desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
  );
  console.info(
    `${info.project.name} Historical Run: ${words} visible words at ${result.width}px`,
  );
  await screenshot(page, `historical-${info.project.name}`, !desktop);

  // The scrubber moves the flow graph, the balances and the table together.
  const label = page.locator("#hour-label");
  const exploiterOne = page.locator('#flow g[data-id="exploiter-1"]');
  const coldWallet = page.locator('#flow g[data-id="cold-wallet-1"]');
  await expect(label).toHaveText("21 Feb 14:00 UTC");
  await expect(page.locator("#hour")).toHaveAttribute(
    "aria-valuetext",
    "21 Feb 14:00 UTC",
  );
  await expect(page.locator("#check-warning")).toBeHidden();
  await expect(page.locator("#flow .route.active")).toHaveCount(3 - 2);
  await expect(exploiterOne).toContainText("1,300 tokens");
  await page.locator("#hour").fill("13");
  await expect(label).toHaveText("21 Feb 13:00 UTC");
  await expect(coldWallet).toContainText("1,300 tokens");
  await expect(exploiterOne).toContainText("0 tokens");
  await expect(page.locator("#flow .route")).toHaveCount(0);
  await page.getByRole("button", { name: "+24h" }).click();
  await expect(label).toHaveText("22 Feb 14:00 UTC");
  await page.getByRole("button", { name: "End of window" }).click();
  await expect(label).toHaveText("28 Feb 23:00 UTC");
  await expect(page.locator("#hour")).toHaveValue("191");
  await page.getByRole("button", { name: "Hack hour" }).click();
  await expect(label).toHaveText("21 Feb 14:00 UTC");

  // The token filter limits every view.
  await page.getByRole("button", { name: "mETH", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "mETH", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(exploiterOne).toContainText("100 mETH");
  await page.getByRole("button", { name: "cmETH", exact: true }).click();
  await expect(exploiterOne).toContainText("200 cmETH");
  await page.getByRole("button", { name: "stETH", exact: true }).click();
  await expect(exploiterOne).toContainText("1,000 stETH");
  await page.getByRole("button", { name: "All", exact: true }).click();

  // A node or route shows its exact amounts, address and public source.
  await exploiterOne.focus();
  const selection = page.locator("#selection");
  await expect(selection).toContainText("Bybit Exploiter 1");
  await expect(selection).toContainText(
    "0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  );
  await expect(selection).toContainText("stETH at 21 Feb 14:00 UTC: 1,000");
  await expect(selection.getByRole("link")).toHaveAttribute(
    "href",
    "https://etherscan.io/address/0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  );
  await page.locator('#flow g[data-id="exploiter-2"]').click();
  await expect(selection.getByRole("link")).toHaveCount(2);
  await expect(selection).toContainText("per the FBI");
  await expect(page.locator("#balances svg")).toContainText(
    "Bybit Exploiter 2, hourly balance",
  );
  await page.locator("#flow .hit").first().focus();
  await expect(selection).toContainText("→");
  await expect(selection).toContainText("so far");
  // A route's details do not outlive the token filter that produced them.
  await page.getByRole("button", { name: "mETH", exact: true }).click();
  await expect(selection).toBeHidden();
  await page.getByRole("button", { name: "All", exact: true }).click();

  // Enter and Space select from the keyboard; Enter on a wallet also picks it
  // for the chart.
  await page.locator('#flow g[data-id="exploiter-4"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#balances svg")).toContainText(
    "Bybit Exploiter 4, hourly balance",
  );
  await page.locator("#flow .hit").first().focus();
  await page.keyboard.press("Space");
  await expect(selection).toContainText("→");

  // The chart scrubs too, and Play advances the hour until paused.
  await page.locator("#balances svg").click({ position: { x: 150, y: 80 } });
  await expect(label).not.toHaveText("21 Feb 14:00 UTC");
  await page.getByRole("button", { name: "Hack hour" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(label).not.toHaveText("21 Feb 14:00 UTC");
  await page.locator("#balances svg").click({ position: { x: 150, y: 80 } });
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  const paused = await label.textContent();
  await page.waitForTimeout(400);
  await expect(label).toHaveText(paused);

  // Tables and sources sit behind closed disclosures.
  await page.getByText("Addresses and sources").click();
  await expect(page.locator("#wallets tr")).toHaveCount(6);
  await expect(page.locator("#wallets")).toContainText(
    "0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516",
  );
  await expect(page.locator("#wallets a")).toHaveCount(10);
  await expect(page.locator("#wallets")).toContainText(
    "FBI PSA250226 (per the FBI)",
  );
  await expect(page.locator("#token-sources")).toContainText(
    "0xae7ab96520de3a18e5e111b5eaab095312d7fe84",
  );
  await expect(page.locator("#token-sources a")).toHaveCount(3);
  await page.getByText("✓ Cross-check passed (3)").click();
  await expect(page.locator("#checks li")).toHaveCount(3);

  await recordedTab(page).focus();
  await recordedTab(page).press("ArrowRight");
  await expect(walletTab(page)).toBeFocused();
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#report")).toBeHidden();
  await expect(runButton(page)).toBeVisible();
  await expect(page.locator("#cost")).toHaveText("$0.50 spending cap");
  await expect(page.locator("#escrow-note")).toContainText(
    "Unspent USDC stays in that channel, and your wallet can withdraw it later on Base in two transactions an hour apart",
  );
  const walletWords = await page.evaluate(visibleWords);
  expect(walletWords).toBeLessThanOrEqual(260);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    result.width,
  );
  expect(mcp).toBe(0);
  console.info(
    `${info.project.name} Run with your Wallet: ${walletWords} visible words`,
  );
  await screenshot(page, `wallet-${info.project.name}`, !desktop);
  await walletTab(page).press("Home");
  await expect(recordedTab(page)).toBeFocused();

  await background.locator("summary").click();
  await expect(background).toContainText("erc20.wallet_transfers");
  await expect(background).toContainText("erc20.token_balance");
  await expect(background).toContainText(
    "Per the FBI, the theft is attributed to North Korea (TraderTraitor)",
  );
});

test("one wallet signature shows a checked live result in the shared panel", async ({
  page,
}, info) => {
  await installWallet(page);
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.locator("#cost")).toContainText("Live run", {
    timeout: 30000,
  });
  await expect(page.locator("#cost")).toContainText("$0.50 spending cap");
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#answer")).not.toHaveClass(/placeholder/);
  await expect(page.locator("#answer p").first()).toContainText(
    "Bybit: Cold Wallet 1 sent 1,000 stETH",
  );
  await expect(page.locator("#flow svg")).toBeVisible();
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(380);
  console.info(
    `${info.project.name} completed wallet run: ${words} visible words`,
  );
  await recordedTab(page).click();
  await expect(page.locator("#recorded-cost")).toBeVisible();
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    "recordings/historical-run.json",
  );
  await openWallet(page);
  await expect(page.locator("#flow svg")).toBeVisible();
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
});

for (const [field, value] of [
  ["amount", "500001"],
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
      field === "amount"
        ? "above the spending cap"
        : "Unsupported payment terms",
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
      JSON.parse(localStorage.getItem("testril:bybit-hack-trail:journal")),
    );
    expect(saved.pending).toMatchObject({
      operation: "read",
      deposit: "500000",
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
  await expect(page.locator("#flow svg")).toBeVisible();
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

test("a real recorded run hides the pending notice and shows what it paid on Historical Run only", async ({
  page,
}) => {
  await page.route("**/recordings/historical-run.json", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    return route.fulfill({
      response,
      json: {
        ...json,
        metadata: { kind: "recorded", label: "Recorded Testril run" },
        spentAtoms: "333000",
      },
    });
  });
  await page.goto("/");
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#answer")).not.toHaveClass(/placeholder/);
  await expect(page.locator("#recorded-cost")).toHaveText(
    "This recorded run paid $0.33 in total for its quotes.",
  );
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    "Testril$0.33Minutes",
  );
  await expect(page.locator("#cost-rows tr").first()).not.toContainText("est.");
  await expect(page.locator("body")).not.toContainText("$X.XX");
  await walletTab(page).click();
  await expect(page.locator("#recorded-cost")).toBeHidden();
  await recordedTab(page).click();
  await expect(page.locator("#recorded-cost")).toBeVisible();
});

test("a recorded run that does not say what it paid is refused", async ({
  page,
}) => {
  await page.route("**/recordings/historical-run.json", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    return route.fulfill({
      response,
      json: (({ spentAtoms, ...rest }) => ({
        ...rest,
        metadata: { kind: "recorded" },
      }))(json),
    });
  });
  await page.goto("/");
  await expect(page.locator("#recorded-error")).toBeVisible();
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#report")).toBeHidden();
});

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

async function alteredRecording(page, change) {
  await page.route("**/recordings/historical-run.json", async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, json: change(await response.json()) });
  });
}

test("a failed cross-check shows a warning with every disclosure closed", async ({
  page,
}) => {
  await alteredRecording(page, (json) => ({
    ...json,
    report: {
      ...json.report,
      checks: { ok: false, error: "A balance does not follow its transfers." },
    },
  }));
  await page.goto("/");
  await expect(page.locator("#check-warning")).toBeVisible();
  await expect(page.locator("#check-warning")).toContainText(
    "Cross-check failed: A balance does not follow its transfers. Do not rely on these figures.",
  );
  await expect(page.locator("details[open]")).toHaveCount(0);
});

test("with no Cold Wallet 1 transfer to Exploiter 1 the hack-hour jumps are hidden", async ({
  page,
}) => {
  await alteredRecording(page, (json) => ({
    ...json,
    report: {
      ...json.report,
      view: { ...json.report.view, hackHour: null },
    },
  }));
  await page.goto("/");
  await expect(page.locator("#hour-label")).toHaveText("21 Feb 00:00 UTC");
  await expect(page.getByRole("button", { name: "Hack hour" })).toBeHidden();
  await expect(page.getByRole("button", { name: "+24h" })).toBeHidden();
  await expect(
    page.getByRole("button", { name: "End of window" }),
  ).toBeVisible();
});

test("a recording missing its flows is refused, and a rendering failure is caught", async ({
  page,
}) => {
  await alteredRecording(page, (json) => {
    const { flows: _, ...view } = json.report.view;
    return { ...json, report: { ...json.report, view } };
  });
  await page.goto("/");
  await expect(page.locator("#recorded-error")).toBeVisible();
  await expect(page.locator("#report")).toBeHidden();
  await page.unroute("**/recordings/historical-run.json");
  await alteredRecording(page, (json) => ({
    ...json,
    report: {
      ...json.report,
      view: { ...json.report.view, tokens: undefined },
    },
  }));
  await page.reload();
  await expect(page.locator("#recorded-error")).toBeVisible();
  await expect(page.locator("#report")).toBeHidden();
});
