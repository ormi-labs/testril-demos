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

// A node is a button when stacked and a bar or card in the diagram.
const nodeTarget = (page, id) =>
  page
    .locator(
      `#flow button[data-id="${id}"], #flow [data-id="${id}"] .bar, #flow [data-id="${id}"] .card`,
    )
    .first();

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

test("the pending fixture tells the whole story at a glance and cites its sources without a wallet", async ({
  page,
}, info) => {
  await serveFixture(page);
  let mcp = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/mcp")) mcp++;
  });
  await page.goto("/");
  const desktop = info.project.name === "desktop";
  await expect(recordedTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(walletTab(page)).toHaveAttribute("tabindex", "-1");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Hack Investigation",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Where did the stolen funds go?" }),
  ).toBeVisible();
  await expect(page.locator("#subtitle")).toHaveText(
    "The Bybit theft, Feb 2025",
  );
  await expect(page.locator("#context")).toHaveText(
    "Ethereum · 21 Feb – 4 Mar 2025 (UTC)",
  );
  await expect(page.locator("#pending-notice")).toContainText(
    "placeholder fixture data",
  );
  await expect(page.locator("#answer p")).toHaveCount(2);
  await expect(page.locator("#answer p").first()).toContainText(
    "401,000 ETH, 90,000 stETH, 8,000 mETH and 15,000 cmETH left Bybit Cold Wallet 1 in block",
  );
  await expect(page.locator("#answer")).toHaveClass(/placeholder/);

  // Costs: four rows, the Testril one from the recording, one quote sentence.
  await expect(page.locator("#cost-rows tr")).toHaveCount(4);
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    "Testril$0.22Minutes, three MCP query typesPay-per-query in USDC; no API key or account",
  );
  await expect(page.locator("#cost-rows tr").nth(3)).toContainText(
    "Archive RPCAlchemy $0.50/1M CUs (Pay-go); QuickNode $49/mo (Build)Hours + custom codeArchive reads for 54 wallets; compute use unknown",
  );
  await expect(page.locator(".costs > p")).toHaveText(
    "Before paying Testril, the agent gets an itemized quote with the exact USDC amount, and it pays only that.",
  );
  await expect(page.locator("body")).not.toContainText(/\best\./);
  await expect(page.locator("#cost-sources")).toHaveCSS("margin-top", "24px");
  const sources = page.locator("#cost-sources");
  await expect(sources.locator("li").first()).toBeHidden();
  await sources.locator("summary").click();
  await expect(sources).toContainText("Prices published on 30 Dec 2026");
  await expect(sources).toContainText("ETH balances for 54 wallets");
  await expect(
    sources.locator("a[href='https://dune.com/pricing']"),
  ).toBeVisible();
  await expect(
    sources.locator("a[href*='certik.com/skynet-report']"),
  ).toBeVisible();
  await sources.locator("summary").click();
  await expect(runButton(page)).toBeHidden();

  // The flow is drawn to scale, with five stages and no unexplained labels.
  await expect(page.locator("#flow")).toBeVisible();
  const stages = page.locator(desktop ? "#flow svg text.stage" : "#flow h3");
  await expect(stages).toHaveText([
    "1 Takeover",
    "2 Theft",
    "3 Conversion & recovery",
    "4 Dispersal",
    "5 Laundering",
  ]);
  const size = async (id) => {
    const box = await page.locator(`[data-segment="${id}"]`).boundingBox();
    return desktop ? box.height : box.width;
  };
  const [eth, steth] = [await size("exp1-ETH"), await size("exp1-stETH")];
  expect(eth / steth).toBeGreaterThan((401000 / 90000) * 0.95);
  expect(eth / steth).toBeLessThan((401000 / 90000) * 1.05);
  const visible = await page.evaluate(() => document.body.innerText);
  expect(visible).not.toMatch(/Exploiter \d|Untracked/);
  expect(visible).toContain("Bybit CEO, 4 Mar");
  expect(visible).toContain("~83%");
  await expect(page.locator("#flow")).toContainText(
    "Recovered by mETH Protocol",
  );
  await expect(page.locator("details[open]")).toHaveCount(0);

  // The chart opens on 12 days, hourly, with its milestones.
  await expect(page.locator("#tab-days")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const chart = page.locator("#timeline-chart svg");
  await expect(chart.locator("polyline")).toHaveCount(3);
  await expect(chart).toContainText("Theft");
  await expect(chart).toContainText("cmETH recovered");
  await expect(chart).toContainText("Swap Consolidator empties");
  await expect(chart).toContainText("83% in bitcoin, reported");
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(380);
  const result = await page.evaluate(() => ({
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(result.pageWidth).toBe(result.width);
  expect(mcp).toBe(0);
  expect(page.viewportSize()).toEqual(
    desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
  );
  console.info(
    `${info.project.name} Historical Run: ${words} visible words at ${result.width}px`,
  );
  await screenshot(page, `historical-${info.project.name}`, true);

  // The 3-hour tab draws every block, and a hover reads a value.
  await page.locator("#tab-hours").click();
  await expect(page.locator("#tab-hours")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(chart.locator("polyline")).toHaveCount(5);
  await expect(chart.locator("polyline").first()).toHaveAttribute(
    "data-series",
    "Bybit Cold Wallet 1",
  );
  await chart.click({ position: { x: 150, y: 60 } });
  await expect(page.locator("#readout")).toContainText("block ");
  await screenshot(page, `hours-${info.project.name}`, true);
  await page.locator("#tab-hours").press("Home");
  await expect(page.locator("#tab-days")).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // A node shows its exact amounts, address and public sources.
  const selection = page.locator("#selection");
  await expect(selection).toBeHidden();
  await nodeTarget(page, "exp1").click();
  await expect(selection).toContainText("Primary Receiver");
  await expect(selection).toContainText(
    "0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  );
  await expect(selection.getByRole("link").first()).toHaveAttribute(
    "href",
    "https://etherscan.io/address/0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  );
  await nodeTarget(page, "cold1").click();
  await expect(selection).toContainText("per the FBI");
  await expect(selection).toContainText("Sweeper contract");
  await nodeTarget(page, "outcome").click();
  await expect(selection).toContainText("The shares overlap");

  // Tables and sources sit behind closed disclosures.
  await page.getByText("Addresses & sources").click();
  await expect(page.locator("#wallets tr")).toHaveCount(6);
  await expect(page.locator("#wallets")).toContainText("DEX Swapper");
  await expect(page.locator("#wallets")).toContainText(
    "0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516",
  );
  await expect(page.locator("#dispersal-sources a")).toHaveCount(49);
  await expect(page.locator("#token-sources a")).toHaveCount(3);
  await page.getByText("✓ Cross-check passed (10)").click();
  await expect(page.locator("#checks li")).toHaveCount(10);

  await recordedTab(page).focus();
  await recordedTab(page).press("ArrowRight");
  await expect(walletTab(page)).toBeFocused();
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#report")).toBeHidden();
  await expect(runButton(page)).toBeVisible();
  // Before a run, the wallet tab shows no Costs section and no fee figures.
  await expect(page.locator("section.costs")).toBeHidden();
  await expect(page.locator("#cost-sources")).toBeHidden();
  const walletText = await page.evaluate(() => document.body.innerText);
  expect(walletText).not.toMatch(/\$\d|spending cap/i);
  await expect(page.locator("#escrow-note")).toContainText(
    "Unspent USDC stays in that channel, and your wallet can withdraw it later on Base in two transactions an hour apart",
  );
  const walletWords = await page.evaluate(visibleWords);
  expect(walletWords).toBeLessThanOrEqual(260);
  await expect(page.getByRole("link", { name: /View Source/ })).toHaveAttribute(
    "target",
    "_blank",
  );
  await expect(page.getByRole("link", { name: /View Source/ })).toHaveAttribute(
    "rel",
    /noopener noreferrer/,
  );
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

  const background = page.locator("#background");
  await background.locator("summary").click();
  await expect(background).toContainText("native.balance");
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
  await expect(page.locator("#cost")).not.toContainText("spending cap");
  // The finished run shows Costs with what it paid (100 atoms a read).
  await expect(page.locator("section.costs")).toBeVisible();
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    /Testril\$\d+\.\d+Minutes/,
  );
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    (await page.locator("#cost").textContent()).match(/\$\d+\.\d\d/)[0],
  );
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#answer")).not.toHaveClass(/placeholder/);
  await expect(page.locator("#answer p").first()).toContainText(
    "401,000 ETH, 90,000 stETH",
  );
  await expect(page.locator('#flow [data-id="cold1"]').first()).toBeVisible();
  await expect(page.locator("#checks .failed")).toHaveCount(0);
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
  expect(await page.evaluate(() => window.walletSignatures)).toBe(1);
  const words = await page.evaluate(visibleWords);
  expect(words).toBeLessThanOrEqual(420);
  console.info(
    `${info.project.name} completed wallet run: ${words} visible words`,
  );
  await recordedTab(page).click();
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    "recordings/historical-run.json",
  );
  await openWallet(page);
  await expect(page.locator('#flow [data-id="cold1"]').first()).toBeVisible();
  await expect(page.getByText("Download this run")).toHaveAttribute(
    "href",
    /^blob:/,
  );
});

for (const [field, value] of [
  ["amount", "650001"],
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
        ? "above this run's payment limit"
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
      deposit: "650000",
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
  await expect(page.locator('#flow [data-id="cold1"]').first()).toBeVisible();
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

test("a real recorded run hides the pending notice and shows what it paid", async ({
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
        carriedAtoms: undefined,
        carriedPayments: undefined,
      },
    });
  });
  await page.goto("/");
  await expect(page.locator("#pending-notice")).toBeHidden();
  await expect(page.locator("#answer")).not.toHaveClass(/placeholder/);
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    "Testril$0.33Minutes",
  );
  await expect(page.locator("#cost-rows tr").first()).not.toContainText("(est");
  await expect(page.locator("body")).not.toContainText(/\$X\.X{2}/);
});

test("the shipped recording shows the cost of producing its data, not just its reads", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#cost-rows tr").first()).toContainText(
    "Testril$0.42Minutes",
  );
  await expect(page.locator("body")).not.toContainText("$0.0024Minutes");
  const parts = page.locator("#fee-parts");
  await expect(parts).toBeHidden();
  await page.locator("#cost-sources summary").click();
  await expect(parts).toHaveText(
    "Testril fees: $0.415683 to index + $0.002400 reads = $0.418083. Token balances and transfers were indexed by earlier runs and are not counted.",
  );
  await openWallet(page);
  await expect(page.locator("#costs")).toBeHidden();
  await expect(page.locator("#cost-sources")).toBeHidden();
});

test("the 8,049 ETH branch and the chart's event labels stay clear of all text at desktop widths", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "drawn on desktop only");
  const crossings = () => {
    const box = (element) => {
      const { x, y, width, height } = element.getBBox();
      return { left: x, right: x + width, top: y, bottom: y + height };
    };
    const meets = (a, b) =>
      a.left < b.right &&
      b.left < a.right &&
      a.top < b.bottom &&
      b.top < a.bottom;
    const flow = document.querySelector("#flow svg");
    const branch = box(flow.querySelector('[data-flow="later"]'));
    const flowText = [...flow.querySelectorAll("text")].map(box);
    const chart = document.querySelector("#timeline-chart svg");
    const labels = [...chart.querySelectorAll("text.mark-label")].map(box);
    const lines = [...chart.querySelectorAll("line.mark")].map((line) => ({
      left: Number(line.getAttribute("x1")) - 0.5,
      right: Number(line.getAttribute("x1")) + 0.5,
      top: Number(line.getAttribute("y1")),
      bottom: Number(line.getAttribute("y2")),
    }));
    return {
      branchOnText: flowText.filter((text) => meets(branch, text)).length,
      labelsMeeting: labels.filter((a, i) =>
        labels.some((b, j) => i < j && meets(a, b)),
      ).length,
      linesThroughLabels: lines.filter((line, i) =>
        labels.some((label, j) => i !== j && meets(line, label)),
      ).length,
      labels: labels.length,
    };
  };
  await page.goto("/");
  for (const width of [1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('#flow [data-flow="later"]')).toBeAttached();
    await expect(
      page.locator("#timeline-chart svg text.mark-label"),
    ).toHaveCount(4);
    const found = await page.evaluate(crossings);
    expect(found, `at ${width}px`).toEqual({
      branchOnText: 0,
      labelsMeeting: 0,
      linesThroughLabels: 0,
      labels: 4,
    });
  }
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

test("a recording missing its theft is refused, and a rendering failure is caught", async ({
  page,
}) => {
  await alteredRecording(page, (json) => {
    const { theft: _, ...view } = json.report.view;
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
