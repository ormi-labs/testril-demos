import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { hashDomain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { asset } from "../src/payments.mjs";
import { transferMoves } from "../src/report.mjs";
import { timelineModel } from "../public/timeline-model.js";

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
  expect(words).toBeLessThanOrEqual(450);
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
  await expect(page.locator("#readout")).toContainText("21 Feb:");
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
  await page.locator("#wallet-details summary").click();
  await expect(page.locator("#wallets tr")).toHaveCount(6);
  await expect(page.locator("#wallets")).toContainText("DEX Swapper");
  await expect(page.locator("#wallets")).toContainText(
    "Sweeper contract 0xbdd0…9516",
  );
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
  expect(words).toBeLessThanOrEqual(490);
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
    "Testril$0.65Minutes",
  );
  await expect(page.locator("body")).not.toContainText("$0.0024Minutes");
  const parts = page.locator("#fee-parts");
  await expect(parts).toBeHidden();
  await page.locator("#cost-sources summary").click();
  await expect(parts).toHaveText(
    "Testril fees include data indexed by earlier runs over a wider window.",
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

// How much of a bar has moved: its height in the diagram, its width stacked.
const movedSize = (page, id) =>
  page.evaluate((segment) => {
    const box = document
      .querySelector(`[data-segment="${segment}"]`)
      .getBoundingClientRect();
    return document.querySelector("#flow .stack") ? box.width : box.height;
  }, id);

// A wallet or bar is faint until the timeline reaches it.
const reached = (page, id, which = 0) =>
  page.evaluate(
    ([dataId, at]) =>
      !document
        .querySelectorAll(`#flow [data-id="${dataId}"]`)
        [at].closest(".unreached"),
    [id, which],
  );

const eventButton = (page, name) =>
  page.locator("#events button", { hasText: name });

test("the timeline opens on the end state, plays from the start and jumps to key events", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/");
  const range = page.locator("#timeline-range");
  const time = page.locator("#timeline-time");
  const last = Number(await range.getAttribute("max"));
  expect(last).toBeGreaterThan(30);
  await expect(range).toHaveValue(String(last));
  await expect(time).toHaveText("4 Mar");
  await expect(page.locator("#events li")).toHaveCount(6);
  await expect(page.locator("#events [aria-current]")).toContainText(
    "CEO report",
  );
  await expect(page.locator("#flow .unreached")).toHaveCount(0);
  const full = await movedSize(page, "dispersal-ETH");
  expect(full).toBeGreaterThan(50);

  // The dated list names each event with its time.
  await expect(page.locator("#events")).toHaveText(
    /Theft21 Feb · 14:16Swaps21 Feb · 14:41–15:32Dispersal21 Feb · 14:56–16:05cmETH recovered22 Feb · 09:00 hourSwap Consolidator empties3 Mar · 18:00 hourCEO report4 Mar/,
  );

  // Clicking an event shows the diagram as of that moment.
  await eventButton(page, "Theft").click();
  await expect(time).toHaveText("21 Feb, 14:16 UTC");
  await expect(page.locator("#events [aria-current]")).toContainText("Theft");
  expect(await reached(page, "cold1")).toBe(true);
  expect(await reached(page, "exp1")).toBe(true);
  for (const id of ["exp2", "exp5", "dispersal", "recovered", "outcome"])
    expect(await reached(page, id), id).toBe(false);
  expect(await movedSize(page, "dispersal-ETH")).toBe(0);

  await eventButton(page, "Swaps").click();
  await expect(time).toHaveText("21 Feb, 15:32 UTC");
  for (const id of ["exp2", "exp5", "exp4"])
    expect(await reached(page, id), id).toBe(true);
  expect(await reached(page, "recovered")).toBe(false);
  const sent = await movedSize(page, "dispersal-ETH");
  expect(sent).toBeGreaterThan(0);
  expect(sent).toBeLessThan(full / 10);

  await eventButton(page, "Dispersal").click();
  await expect(time).toHaveText("21 Feb, 16:05 UTC");
  expect(await movedSize(page, "dispersal-ETH")).toBeCloseTo(full, 0);
  expect(await reached(page, "recovered")).toBe(false);
  expect(await reached(page, "exp5", 1)).toBe(false);

  await eventButton(page, "cmETH recovered").click();
  await expect(time).toHaveText("22 Feb, 09:00 UTC hour");
  expect(await reached(page, "recovered")).toBe(true);
  expect(await reached(page, "exp5", 1)).toBe(false);

  await eventButton(page, "Swap Consolidator empties").click();
  await expect(time).toHaveText("3 Mar, 18:00 UTC hour");
  expect(await reached(page, "exp5", 1)).toBe(true);
  expect(await reached(page, "outcome")).toBe(false);

  await eventButton(page, "CEO report").click();
  await expect(time).toHaveText("4 Mar");
  expect(await reached(page, "outcome")).toBe(true);
  await expect(page.locator("#flow .unreached")).toHaveCount(0);

  // The scrubber moves the same position.
  await range.fill("10");
  await expect(time).toHaveText(/^21 Feb, \d\d:\d\d UTC$/);
  await expect(page.locator("#events [aria-current]")).toContainText("Theft");
  await range.press("ArrowRight");
  await expect(range).toHaveValue("11");

  // Play from the end starts again from the beginning and stops at the end.
  await range.fill(String(last));
  const play = page.locator("#play");
  await expect(play).toHaveText("Play");
  await play.click();
  await expect(play).toHaveText("Pause");
  await expect(range).toHaveValue("0");
  await expect(time).toHaveText("21 Feb, 14:00 UTC");
  expect(await reached(page, "exp1")).toBe(false);
  await page.clock.runFor(350 * 5 + 10);
  await expect(range).toHaveValue("5");
  await play.click();
  await expect(play).toHaveText("Play");
  await page.clock.runFor(350 * 5);
  await expect(range).toHaveValue("5");
  await play.click();
  await page.clock.runFor(350 * (last + 2));
  await expect(range).toHaveValue(String(last));
  await expect(play).toHaveText("Play");
  await expect(page.locator("#flow .unreached")).toHaveCount(0);
});

// Moves the scrubber to the stop at a block. Stops show times, so the shipped
// recording's own model says which stop that is.
const shipped = JSON.parse(
  await readFile(
    new URL("../recordings/historical-run.json", import.meta.url),
    "utf8",
  ),
);
const shippedStops = timelineModel(
  shipped.report.view,
  transferMoves(shipped.data),
).stops;
async function goToBlock(page, block) {
  const at = shippedStops.findIndex((stop) => stop.block === block);
  if (at < 0) throw new Error(`No stop at block ${block}`);
  await page.locator("#timeline-range").fill(String(at));
  await expect(page.locator("#timeline-time")).toHaveText(
    shippedStops[at].label,
  );
}

const ribbonPath = (page, venue) =>
  page
    .locator(`#flow path[fill="url(#venue-${venue})"]:not(.ghost)`)
    .getAttribute("d");

test("the consolidator, venues and cmETH Holder fill only after their own recorded receipt", async ({
  page,
}, info) => {
  await page.goto("/");
  const desktop = info.project.name === "desktop";
  const full = await movedSize(page, "exp5-ETH");
  const fullDodo = desktop ? await ribbonPath(page, "dodo") : null;
  const dodo = () =>
    desktop ? ribbonPath(page, "dodo") : movedSize(page, "exp2-dodo");
  const fullDodoSize = desktop ? null : await movedSize(page, "exp2-dodo");

  // Block 21895387: the first venue was paid; nothing else has received.
  await goToBlock(page, 21895387);
  expect(await movedSize(page, "exp5-ETH")).toBe(0);
  expect(await reached(page, "exp4")).toBe(false);
  expect(await dodo()).not.toBe(desktop ? fullDodo : fullDodoSize);
  if (!desktop) expect(await dodo()).toBe(0);

  // The consolidator's first receipt is at block 21895396, its last at
  // 21895630; it is not full at the swaps' last venue send.
  await goToBlock(page, 21895396);
  const first = await movedSize(page, "exp5-ETH");
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(full / 5);
  await goToBlock(page, 21895607);
  expect(await movedSize(page, "exp5-ETH")).toBeLessThan(full * 0.99);
  await goToBlock(page, 21895630);
  expect(await movedSize(page, "exp5-ETH")).toBeCloseTo(full, 0);

  // DODO's one send is at block 21895553; the cmETH Holder gets its cmETH at
  // block 21895586.
  await goToBlock(page, 21895543);
  expect(await dodo()).not.toBe(desktop ? fullDodo : fullDodoSize);
  await goToBlock(page, 21895553);
  expect(await dodo()).toBe(desktop ? fullDodo : fullDodoSize);
  await goToBlock(page, 21895577);
  expect(await reached(page, "exp4")).toBe(false);
  await goToBlock(page, 21895586);
  expect(await reached(page, "exp4")).toBe(true);
});

test("the balance chart has a heading and a marker that follows the timeline", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Wallet ETH balances" }),
  ).toBeVisible();
  const marker = page.locator("#timeline-chart .position");
  const visible = () => expect(marker).toHaveAttribute("visibility", "visible");
  const at = async () => Number(await marker.getAttribute("x1"));
  const marks = async () =>
    (
      await page
        .locator("#timeline-chart line.mark")
        .evaluateAll((lines) =>
          lines.map((line) => Number(line.getAttribute("x1"))),
        )
    ).toSorted((a, b) => a - b);
  await visible();

  // On the 12-day tab it sits on the chart's own marks: theft, cmETH
  // recovered, the consolidator empty and the report.
  const [theftMark, cmethMark, emptiedMark, reportMark] = await marks();
  for (const [name, mark] of [
    ["cmETH recovered", cmethMark],
    ["Swap Consolidator empties", emptiedMark],
    ["CEO report", reportMark],
  ]) {
    await eventButton(page, name).click();
    await visible();
    expect(Math.abs((await at()) - mark), name).toBeLessThan(0.01);
  }
  // Samples are end-of-hour balances. Before the theft the marker is one
  // sample before the 14:00 sample, so the chart shows what the flow shows.
  const spacing = (cmethMark - theftMark) / 19;
  await page.locator("#timeline-range").fill("0");
  expect(Math.abs((await at()) - (theftMark - spacing))).toBeLessThan(0.01);
  await eventButton(page, "Theft").click();
  expect(await at()).toBeGreaterThan(theftMark - spacing);
  expect(await at()).toBeLessThan(theftMark);

  // On the 3-hour tab it sits on the block, and is absent after the window.
  await page.locator("#tab-hours").click();
  await visible();
  const block = {};
  for (const name of ["Theft", "Swaps", "Dispersal"]) {
    await eventButton(page, name).click();
    await visible();
    block[name] = await at();
  }
  // Blocks 21895251, 21895630 and 21895793 are steps 80, 459 and 622.
  const ratio = (block.Swaps - block.Theft) / (block.Dispersal - block.Theft);
  expect(Math.abs(ratio - (459 - 80) / (622 - 80))).toBeLessThan(0.002);
  await eventButton(page, "cmETH recovered").click();
  await expect(marker).toHaveAttribute("visibility", "hidden");

  // The marker is drawn behind the legends, which have a halo.
  const layers = await page.evaluate(() => {
    const chart = document.querySelector("#timeline-chart svg");
    const key = chart.querySelector("text.key");
    return {
      first: chart.firstElementChild.getAttribute("class"),
      paintOrder: getComputedStyle(key).paintOrder,
      halo: getComputedStyle(key).strokeWidth,
    };
  });
  expect(layers).toEqual({
    first: "position",
    paintOrder: "stroke",
    halo: "3px",
  });
  await eventButton(page, "Theft").click();
  await page.locator("#timeline-range").fill("0");
  await visible();

  // Hovering reads values and leaves the marker where the timeline is.
  const before = await at();
  await page
    .locator("#timeline-chart svg")
    .click({ position: { x: 300, y: 60 } });
  await expect(page.locator("#readout")).toContainText(/\d\d:\d\d UTC/);
  expect(await at()).toBe(before);
});

test("the scrubber never covers the flow diagram as the page scrolls", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".scrubber")).toHaveCSS("position", "static");
  const flow = page.locator("#flow");
  for (const fraction of [0, 0.15, 0.3, 0.5, 0.8]) {
    await page.evaluate(
      (at) => scrollTo(0, document.documentElement.scrollHeight * at),
      fraction,
    );
    const [bar, drawing] = await Promise.all([
      page.locator(".scrubber").boundingBox(),
      flow.boundingBox(),
    ]);
    const apart =
      bar.y + bar.height <= drawing.y + 0.5 ||
      drawing.y + drawing.height <= bar.y + 0.5;
    expect(apart, `at ${fraction} of the page`).toBe(true);
  }
  // Focusing the range scrolls it into view without moving it over the flow.
  await page.locator("#timeline-range").focus();
  const [bar, drawing] = await Promise.all([
    page.locator(".scrubber").boundingBox(),
    flow.boundingBox(),
  ]);
  expect(bar.y + bar.height).toBeLessThanOrEqual(drawing.y + 0.5);
});

const address = {
  cold1: "0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4",
  exp1: "0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  exp2: "0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e",
  exp4: "0x1542368a03ad1f03d96d51b414f4738961cf4443",
  exp5: "0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92",
};
const shortOf = (value) => `${value.slice(0, 6)}…${value.slice(-4)}`;

test("each wallet shows its address in the diagram and in an open table", async ({
  page,
}) => {
  await page.goto("/");
  const shown = page.locator("#flow a.address");
  await expect(shown).toHaveCount(6);
  // An address link is its own control, never inside a wallet's button.
  expect(
    await shown.evaluateAll(
      (links) =>
        links.filter((link) => link.closest('[role="button"], button')).length,
    ),
  ).toBe(0);
  for (const [id, full] of Object.entries(address)) {
    const link = page.locator(
      `#flow a.address[href="https://etherscan.io/address/${full}"]`,
    );
    await expect(link, id).toHaveCount(1);
    await expect(link).toHaveText(shortOf(full));
    await expect(link).toBeVisible();
  }
  await expect(shown.last()).toHaveText("Addresses below");

  // The table is open and sits between the figure and the costs.
  const table = page.locator(".addresses table");
  await expect(table).toBeVisible();
  await expect(page.locator("#address-rows tr")).toHaveCount(5);
  const rows = await page.locator("#address-rows tr").allInnerTexts();
  expect(rows.map((row) => row.replace(/\s+/g, " ").trim())).toEqual([
    `Bybit Cold Wallet 1 ${address.cold1}`,
    `Primary Receiver ${address.exp1}`,
    `DEX Swapper ${address.exp2}`,
    `cmETH Holder ${address.exp4}`,
    `Swap Consolidator ${address.exp5}`,
  ]);
  for (const full of Object.values(address))
    await expect(
      page.locator(
        `#address-rows a[href="https://etherscan.io/address/${full}"]`,
      ),
    ).toHaveText(full);
  const edges = await page.evaluate(() => ({
    figure: document.querySelector("figure").getBoundingClientRect().bottom,
    provenance: document.querySelector("#provenance").getBoundingClientRect()
      .bottom,
    table: document.querySelector(".addresses").getBoundingClientRect(),
    costs: document.querySelector("#costs").getBoundingClientRect().top,
  }));
  expect(edges.table.top).toBeGreaterThanOrEqual(edges.provenance);
  expect(edges.table.top).toBeGreaterThanOrEqual(edges.figure);
  expect(edges.table.bottom).toBeLessThanOrEqual(edges.costs);
  await expect(page.locator("#wallet-details")).not.toHaveAttribute("open", "");

  // The 49 dispersal wallets are real addresses, grouped by sender.
  const dispersal = page.locator("#dispersal-addresses");
  await expect(dispersal.locator("summary")).toHaveText("49 dispersal wallets");
  await expect(dispersal.locator("a").first()).toBeHidden();
  await dispersal.locator("summary").click();
  await expect(dispersal.locator("h3")).toHaveText([
    "From the Primary Receiver (40)",
    "From the Swap Consolidator (9)",
  ]);
  await expect(dispersal.locator("ol").first().locator("li")).toHaveCount(40);
  await expect(dispersal.locator("ol").last().locator("li")).toHaveCount(9);
  const links = await dispersal
    .locator("a")
    .evaluateAll((all) => all.map((a) => [a.textContent, a.href]));
  expect(links).toHaveLength(49);
  expect(new Set(links.map(([text]) => text)).size).toBe(49);
  for (const [text, href] of links) {
    expect(text).toMatch(/^0x[0-9a-f]{40}$/);
    expect(href).toBe(`https://etherscan.io/address/${text}`);
  }
  await expect(page.locator("#wallets")).not.toContainText(address.cold1);
});

test("the diagram's address list link opens the dispersal wallets", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#dispersal-addresses")).not.toHaveAttribute(
    "open",
    "",
  );
  await page.locator('#flow a[href="#dispersal-addresses"]').click();
  await expect(page.locator("#dispersal-addresses")).toHaveAttribute(
    "open",
    "",
  );
  await expect(page.locator("#dispersal-addresses a").first()).toBeVisible();
  // An address link opens Etherscan without selecting the wallet.
  await expect(page.locator("#selection")).toBeHidden();
});

test("addresses and the timeline stay clear of other text and of the ribbons at desktop widths", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "drawn on desktop only");
  const overlaps = () => {
    const flow = document.querySelector("#flow svg");
    const box = (element) => {
      const { x, y, width, height } = element.getBBox();
      return { left: x, right: x + width, top: y + 1, bottom: y + height - 1 };
    };
    const meets = (a, b) =>
      a.left < b.right &&
      b.left < a.right &&
      a.top < b.bottom &&
      b.top < a.bottom;
    const texts = [...flow.querySelectorAll("text")];
    const solid = [
      ...flow.querySelectorAll(
        ".ribbon:not(.ghost), .bar:not(.ghost), .card, .takeover-box",
      ),
    ];
    const addresses = [...flow.querySelectorAll("a.address text")];
    const onShapes = addresses.filter((text) => {
      const { left, right, top, bottom } = box(text);
      const points = [];
      for (const x of [left, (left + right) / 2, right])
        for (const y of [top, (top + bottom) / 2, bottom])
          points.push(new DOMPoint(x, y));
      return solid.some(
        (shape) =>
          shape.isPointInFill(points[0]) ||
          points.some((point) => shape.isPointInFill(point)),
      );
    });
    const names = (list) => list.map((text) => text.textContent);
    const touching = texts.filter((a, i) =>
      texts.some((b, j) => i < j && meets(box(a), box(b))),
    );
    const bounds = [".scrubber", "#events", "#timeline-chart"].map((query) =>
      document.querySelector(query).getBoundingClientRect(),
    );
    const parts = [...document.querySelector(".scrubber").children].map(
      (child) => child.getBoundingClientRect(),
    );
    const apart = parts.every((a, i) =>
      parts.every(
        (b, j) =>
          i >= j ||
          a.right <= b.left + 0.5 ||
          b.right <= a.left + 0.5 ||
          a.bottom <= b.top ||
          b.bottom <= a.top,
      ),
    );
    return {
      addresses: addresses.length,
      onShapes: names(onShapes),
      touching: names(touching),
      scrubberParts: apart,
      overflow: document.documentElement.scrollWidth - innerWidth,
      eventsBelowScrubber: bounds[1].top >= bounds[0].bottom,
    };
  };
  await page.goto("/");
  for (const width of [1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator("#flow a.address")).toHaveCount(6);
    for (const name of ["Theft", "Dispersal", "CEO report"]) {
      await eventButton(page, name).click();
      expect(await page.evaluate(overlaps), `${name} at ${width}px`).toEqual({
        addresses: 6,
        onShapes: [],
        touching: [],
        scrubberParts: true,
        overflow: 0,
        eventsBelowScrubber: true,
      });
    }
  }
});

test("on a phone, addresses sit under their wallets and nothing overflows", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile", "stacked on a phone only");
  await page.goto("/");
  await expect(page.locator("#flow .stack")).toBeVisible();
  await expect(page.locator("#flow a.address")).toHaveCount(6);
  for (const [id, full] of Object.entries(address)) {
    const link = page.locator(
      `#flow a.address[href="https://etherscan.io/address/${full}"]`,
    );
    await expect(link, id).toHaveText(shortOf(full));
    const [row, small] = await Promise.all([
      page.locator(`#flow button[data-id="${id}"]`).first().boundingBox(),
      link.boundingBox(),
    ]);
    expect(small.y, id).toBeGreaterThanOrEqual(row.y + row.height);
    expect(small.x + small.width, id).toBeLessThanOrEqual(390);
  }
  const found = await page.evaluate(() => {
    const parts = [...document.querySelector(".scrubber").children].map(
      (child) => child.getBoundingClientRect(),
    );
    const items = [...document.querySelectorAll("#flow .stack-item")].map(
      (item) => item.getBoundingClientRect(),
    );
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      scrubberStacked: parts.every((a, i) =>
        parts.every(
          (b, j) =>
            i >= j ||
            a.right <= b.left + 0.5 ||
            b.right <= a.left + 0.5 ||
            a.bottom <= b.top + 0.5 ||
            b.bottom <= a.top + 0.5,
        ),
      ),
      itemsApart: items.every((a, i) =>
        items.every(
          (b, j) =>
            i >= j ||
            a.bottom <= b.top + 0.5 ||
            b.bottom <= a.top + 0.5 ||
            a.right <= b.left ||
            b.right <= a.left,
        ),
      ),
      tableOverflow: [
        ...document.querySelectorAll(
          ".addresses tbody td, .addresses tbody th",
        ),
      ].filter((cell) => cell.scrollWidth > cell.clientWidth + 1).length,
    };
  });
  expect(found).toEqual({
    overflow: 0,
    scrubberStacked: true,
    itemsApart: true,
    tableOverflow: 0,
  });
  // The table's column headers are hidden visually, not removed.
  await expect(page.getByRole("columnheader", { name: "Address" })).toHaveCount(
    1,
  );
  const head = await page
    .locator(".addresses thead")
    .evaluate((node) => getComputedStyle(node).display);
  expect(head).not.toBe("none");
  // Walking the timeline fills the stack in as it goes.
  await eventButton(page, "Theft").click();
  expect(await movedSize(page, "dispersal-ETH")).toBe(0);
  await eventButton(page, "CEO report").click();
  expect(await movedSize(page, "dispersal-ETH")).toBeGreaterThan(100);
});

test("unreached events and every address stay readable", async ({ page }) => {
  await page.goto("/");
  await page.locator("#timeline-range").fill("0");
  const found = await page.evaluate(() => {
    const channels = (color) =>
      color
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number);
    const luminance = (color) => {
      const [r, g, b] = channels(color).map((value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (high + 0.05) / (low + 0.05);
    };
    const faded = (element) => {
      for (let node = element; node; node = node.parentElement)
        if (Number(getComputedStyle(node).opacity) < 1) return true;
      return false;
    };
    const events = [
      ...document.querySelectorAll("#events li:not(.reached) button"),
    ];
    const text = [
      ...events.flatMap((button) => [button, button.querySelector("span")]),
    ].map((node) =>
      ratio(
        getComputedStyle(node).color,
        getComputedStyle(events.find((button) => button.contains(node)))
          .backgroundColor,
      ),
    );
    const links = [
      ...document.querySelectorAll(
        "#flow a.address text, #flow a.address, .addresses a",
      ),
    ].filter((link) => link.getClientRects().length);
    return {
      unreachedEvents: events.length,
      lowestEventContrast: Math.min(...text),
      fadedControls: events.filter(faded).length,
      fadedLinks: links.filter(faded).length,
      lowestLinkContrast: Math.min(
        ...links.map((link) =>
          ratio(
            getComputedStyle(link).fill !== "none" && link.tagName === "text"
              ? getComputedStyle(link).fill
              : getComputedStyle(link).color,
            "rgb(255, 255, 255)",
          ),
        ),
      ),
    };
  });
  expect(found.unreachedEvents).toBe(6);
  expect(found.lowestEventContrast).toBeGreaterThanOrEqual(4.5);
  expect(found.fadedControls).toBe(0);
  expect(found.fadedLinks).toBe(0);
  expect(found.lowestLinkContrast).toBeGreaterThanOrEqual(4.5);
});
