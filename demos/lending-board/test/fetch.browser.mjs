import { expect, test } from "@playwright/test";
import { hashDomain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { fixtureNow } from "./fixture.mjs";
import { asset } from "../src/payments.mjs";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(fixtureNow);
});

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
  if (!process.env.LENDING_BOARD_SCREENSHOTS) return;
  await page.evaluate(() => {
    document.activeElement?.blur();
    scrollTo(0, 0);
  });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({
    path: `${process.env.LENDING_BOARD_SCREENSHOTS}/${name}.png`,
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

test("recording renders without a wallet, fits the viewport and uses at most 100 words", async ({
  page,
}, info) => {
  let mcp = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/mcp")) mcp++;
  });
  await page.goto("/");
  await expect(recordedTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(walletTab(page)).toHaveAttribute("tabindex", "-1");
  await expect(
    page.getByRole("tabpanel", { name: "Historical Run" }),
  ).toBeVisible();
  await expect(page.locator("#recorded-note")).toHaveText("· FIXTURE");
  await expect(runButton(page)).toBeHidden();
  await expect(page.locator("#cost")).toBeHidden();
  await expect(page.locator("#headline > div")).toHaveCount(4);
  await expect(page.locator("#timeline svg")).toBeVisible();
  await expect(page.locator("details[open], input")).toHaveCount(0);
  const about = page
    .locator("details.method")
    .filter({ has: page.getByText("About", { exact: true }) });
  const costs = page
    .locator("details.method")
    .filter({ has: page.getByText("Costs", { exact: true }) });
  await expect(about.locator("summary")).toBeVisible();
  await expect(costs.locator("summary")).toBeVisible();
  await expect(
    page.locator("summary").filter({ hasText: "Spending limits" }),
  ).toHaveCount(0);
  await expect(about.locator("p").first()).toBeHidden();
  await expect(
    costs.getByRole("heading", {
      name: "Initial materializations",
      includeHidden: true,
    }),
  ).toBeHidden();
  const result = await page.evaluate(() => ({
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    chartHeight: document.querySelector("#timeline svg").getBoundingClientRect()
      .height,
  }));
  const historicalWords = await page.evaluate(visibleWords);
  expect(historicalWords).toBeLessThanOrEqual(100);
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
      footer: document.querySelector("footer").getBoundingClientRect().bottom,
      height: innerHeight,
    }));
    expect(layout.top).toBe(0);
    expect(layout.wordmark).toBeGreaterThan(0);
    expect(layout.footer).toBeLessThanOrEqual(layout.height);
  }
  await screenshot(page, `${info.project.name}`, true);

  await recordedTab(page).focus();
  await recordedTab(page).press("ArrowRight");
  await expect(walletTab(page)).toBeFocused();
  await expect(walletTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tabpanel", { name: "Run with your Wallet" }),
  ).toBeVisible();
  await expect(page.locator("#report")).toBeHidden();
  await expect(runButton(page)).toBeVisible();
  await expect(page.locator("#cost")).toHaveText("About $10.50 on cached data");
  const walletWords = await page.evaluate(visibleWords);
  expect(walletWords).toBeLessThanOrEqual(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    result.width,
  );
  expect(mcp).toBe(0);
  console.info(
    `${info.project.name} Run with your Wallet: ${walletWords} visible words at ${result.width}px`,
  );
  await screenshot(page, `wallet-tab-${info.project.name}`, true);
  await walletTab(page).press("Home");
  await expect(recordedTab(page)).toBeFocused();
  await expect(page.locator("#timeline svg")).toBeVisible();

  await recordedTab(page).press("End");
  await expect(walletTab(page)).toBeFocused();
  await walletTab(page).press("ArrowLeft");
  await expect(recordedTab(page)).toBeFocused();
  await about.locator("summary").click();
  await costs.locator("summary").click();
  await expect(about).toHaveJSProperty("open", true);
  await expect(costs).toHaveJSProperty("open", true);
  await expect(costs).toContainText("about $1,246");
  await expect(costs).toContainText("Four reads cost about $10.50");
  await expect(costs).toContainText(
    "Production dynamic pricing and cache length",
  );
  await expect(about).toContainText("Base USDC");
  await expect(
    costs.getByRole("heading", { name: "Initial materializations" }),
  ).toBeVisible();
  await expect(
    costs.getByRole("heading", { name: "Reads to build the demo" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    result.width,
  );
  await screenshot(page, `about-costs-${info.project.name}`, true);
});

test("one wallet signature shows a checked live result in the shared panel", async ({
  page,
}, info) => {
  await installWallet(page);
  await page.goto("/");
  await openWallet(page);
  await runButton(page).click();
  await expect(page.locator("#cost")).toContainText("Live run");
  await expect(page.locator("#rates tr")).not.toHaveCount(0);
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
  await expect(page.locator("#checks-summary")).toContainText("passed (4)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize().width,
  );
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(100);
  console.info(
    `${info.project.name} completed wallet run: ${words} visible words`,
  );
  await recordedTab(page).click();
  await expect(page.locator("#recorded-note")).toBeVisible();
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

for (const [field, value] of [
  ["amount", "11000001"],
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
      JSON.parse(localStorage.getItem("testril:lending-board:journal")),
    );
    expect(saved.pending).toMatchObject({
      operation: "read",
      deposit: "11000000",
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
