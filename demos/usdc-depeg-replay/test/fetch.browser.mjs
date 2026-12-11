import { expect, test } from "@playwright/test";
import { hashDomain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { asset } from "../src/payments.mjs";

const account = privateKeyToAccount(`0x${"0".repeat(63)}1`);
const runButton = (page) =>
  page.getByRole("button", { name: "Run it with my wallet" });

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
  await expect(page.locator("#cost")).toContainText("Recorded fixture");
  await expect(page.locator("#headline > div")).toHaveCount(4);
  await expect(page.locator("#timeline svg")).toBeVisible();
  await expect(page.locator("details[open], input")).toHaveCount(0);
  await expect(page.locator("button:visible")).toHaveCount(1);
  const result = await page.evaluate(() => ({
    words: document.body.innerText
      .split(/\s+/u)
      .filter((word) => /[\p{L}\p{N}]/u.test(word)).length,
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    chartHeight: document.querySelector("#timeline svg").getBoundingClientRect()
      .height,
  }));
  expect(result.words).toBeLessThanOrEqual(100);
  expect(result.pageWidth).toBe(result.width);
  expect(result.chartHeight).toBeGreaterThan(220);
  expect(mcp).toBe(0);
  console.info(
    `${info.project.name}: ${result.words} visible words at ${result.width}px`,
  );
  if (process.env.DEPEG_SCREENSHOTS)
    await page.screenshot({
      path: `${process.env.DEPEG_SCREENSHOTS}/${info.project.name}.png`,
      scale: "css",
      fullPage: info.project.name === "mobile",
    });
});

test("one wallet signature replaces the recording with a checked live result", async ({
  page,
}) => {
  await installWallet(page);
  await page.goto("/");
  await runButton(page).click();
  await expect(page.locator("#cost")).toContainText("Live run");
  await expect(page.locator("#burners tr")).not.toHaveCount(0);
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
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
  await runButton(page).click();
  await expect(page.getByRole("status")).toContainText(
    "Payment status is unknown",
  );
  expect(paid).toBe(1);
  await page.reload();
  await expect(page.locator("#timeline svg")).toBeVisible();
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
  await runButton(page).click();
  await expect(page.getByRole("status")).toHaveText(
    "Wallet request cancelled.",
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(0);
  expect(payments).toHaveLength(0);
  await expect(runButton(page)).toBeEnabled();
});
