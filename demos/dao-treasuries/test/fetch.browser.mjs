import { expect, test } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { fixtureBinds, fixtureNow } from "./fixture.mjs";

// Public deterministic test key. Never fund this account.
const account = privateKeyToAccount(`0x${"0".repeat(63)}1`);

async function installWallet(page) {
  await page.exposeFunction("signTestData", (data) =>
    account.signTypedData(data),
  );
  await page.addInitScript((address) => {
    window.walletSignatures = 0;
    window.ethereum = {
      async request({ method, params }) {
        if (method === "eth_requestAccounts") return [address];
        if (method === "eth_chainId") return "0x14a34";
        if (method === "eth_call") return `0x${"0".repeat(128)}`;
        if (method === "eth_signTypedData_v4") {
          window.walletSignatures++;
          return window.signTestData(JSON.parse(params[1]));
        }
        throw new Error(`Unexpected wallet request ${method}`);
      },
    };
  }, account.address);
}

test("one wallet signature fetches the report, its progress and its cross-check", async ({
  page,
}) => {
  await page.clock.setFixedTime(fixtureNow);
  await installWallet(page);
  await page.goto("/");
  await expect(page.locator("#report")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Fetch from Testril" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.locator("#deposit").fill("20");
  await page.getByRole("button", { name: "Fetch from Testril" }).click();
  await expect(page.locator("#fetch-binds li")).toHaveCount(
    fixtureBinds.length,
  );
  await expect(page.locator("#report")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#fetch-overall")).toHaveJSProperty("value", 1);
  await expect(page.locator("#cards tbody tr")).not.toHaveCount(0);
  await expect(page.locator("#checks li")).not.toHaveCount(0);
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fetch again" })).toBeEnabled();
  await expect(page.getByText("Download this run")).toBeVisible();
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
});
