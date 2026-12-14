import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test as base, expect } from "@playwright/test";
import { unzipSync } from "fflate";
import { asOf, sources } from "../public/alt-costs.js";

const expectedRows = [
  [
    "Subgraph on The Graph",
    "≈ $0 estimate for the hourly-state slice only",
    "Minutes",
    "Morpho's subgraph does not record curator moves (only Public Allocator calls), so it cannot answer this as published.",
  ],
  [
    "Dune",
    "$75/month estimate (Analyst)",
    "Hourly-state SQL",
    "Decoded Morpho and vault tables listed. Study credit use unknown.",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy ≈ $3.5 (range ≈ $0.7–$7). QuickNode ≈ 5.7M credits on Build ($49/month). Estimates.",
    "Hours fetching + code",
    "Free tiers limit log ranges. QuickNode’s trial cannot run this scan.",
  ],
  [
    "DIY (free public RPCs)",
    "$0 estimate",
    "Two passes, ~3,900 Python lines, 1.3 GB cache",
    "Repeated 429 rate-limit retries across five free RPCs.",
  ],
];
const expectedWorkload =
  "Workload estimate: 74,525 sampled market-hours at 3 calls each, ~872 log calls, ~59,520 block lookups and 7.06M compute units.";

const test = base.extend({
  page: async ({ page, context, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    const isAllowed = (request) => {
      const { origin: requestOrigin, pathname } = new URL(request.url());
      return requestOrigin === origin && !pathname.startsWith("/mcp");
    };
    const unexpected = [];
    context.on("request", (request) => {
      if (!isAllowed(request)) unexpected.push(request.url());
    });
    await context.route("**/*", (route) =>
      isAllowed(route.request()) ? route.continue() : route.abort(),
    );
    await page.addInitScript(() => {
      Object.defineProperty(window, "ethereum", {
        get() {
          window.walletAccessed = true;
        },
      });
    });
    await use(page);
    expect(unexpected).toEqual([]);
    expect(await page.evaluate(() => window.walletAccessed)).toBeUndefined();
  },
});

test("the study shows its intro, recorded results, and cost comparison", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.locator(".intro strong")).toHaveText([
    "What Morpho is.",
    "What a freeze is.",
    "The idea.",
    "How we tested it fairly.",
  ]);
  await expect(
    page.getByText("A pre-registered test on MetaMorpho"),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "No: watching curators did not beat a simple utilisation alarm.",
      exact: true,
    }),
  ).toBeVisible();
  for (const [label, curator, alarm] of [
    ["Right when it fires", "10.1%", "25.7%"],
    ["Freezes caught", "20.0%", "37.8%"],
    ["Edge over chance", "2.04×", "5.22×"],
    ["Alerts in quiet markets, per market-month", "1.37", "1.16"],
  ]) {
    await expect(
      page.getByRole("img", {
        name: `${label}. Curator signal ${curator}. Simple alarm (utilisation ≥ 95%) ${alarm}.`,
      }),
    ).toBeVisible();
  }
  for (const sentence of [
    "It caught 20.0% of freezes (we needed 30%). When it fired it was right 10.1% of the time, against 25.7% for the simple alarm. Its edge over chance was 2.04× against 5.22× (0.39× as good; we needed 1.5×). It also fired more often in quiet markets: 1.37 vs 1.16 alerts per market-month.",
    "Computed from public-RPC data (Stage 0b study, 14 Dec 2026), pending a Testril-recorded run.",
    "45 freezes cluster in a few events; the Aave side was not tested.",
  ]) {
    await expect(page.getByText(sentence, { exact: true })).toBeVisible();
  }
  const rows = page.locator("#alternative-rows tr");
  await expect(rows).toHaveCount(4);
  for (const [index, expected] of expectedRows.entries()) {
    const row = rows.nth(index);
    await expect(row.locator("th, td")).toHaveText(expected);
    await expect(row.locator("td").first()).toContainText(/estimate/i);
  }
  await expect(page.locator("details")).toHaveCount(2);
  await expect(page.locator("details[open]")).toHaveCount(0);
  const { words, width } = await page.evaluate(() => {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    const visible = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent.closest("script, style, [hidden]")) continue;
      if (parent.closest("details:not([open])") && !parent.closest("summary"))
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (range.getClientRects().length) visible.push(node.textContent);
    }
    return {
      words: visible
        .join(" ")
        .split(/\s+/)
        .filter((word) => /[\p{L}\p{N}]/u.test(word)).length,
      width: document.documentElement.scrollWidth,
    };
  });
  expect(width).toBeLessThanOrEqual(page.viewportSize().width);
  console.log(`${testInfo.project.name}: ${words} visible words`);
  expect(words).toBeLessThanOrEqual(440);
  const screenshots = process.env.SQUEEZE_SCREENSHOTS;
  if (screenshots) {
    const suffix = testInfo.project.name === "mobile" ? "-mobile" : "";
    await page.screenshot({
      path: join(screenshots, `demo-screenshot${suffix}.png`),
      fullPage: true,
      scale: "css",
    });
  }

  await page.getByText("About the method", { exact: true }).click();
  await page.getByText("Sources and assumptions", { exact: true }).click();
  await expect(page.locator("details[open]")).toHaveCount(2);
  await expect(page.getByText(expectedWorkload, { exact: true })).toBeVisible();
  const disclosure = page.locator("#cost-sources");
  const links = await disclosure
    .getByRole("link")
    .evaluateAll((nodes) => nodes.map((node) => node.href));
  expect(links).toEqual(sources.map(([, url]) => url));
  await expect(disclosure.locator("li")).toHaveText(
    sources.map(
      ([label, , date]) =>
        `${label} · checked ${asOf}${date ? ` (${date})` : ""}`,
    ),
  );
  if (process.env.SQUEEZE_ALT_COSTS) {
    const notes = await readFile(process.env.SQUEEZE_ALT_COSTS, "utf8");
    const urls = new Set(notes.match(/https:\/\/[^\s,)]+/g));
    expect(new Set(links)).toEqual(urls);
    const summaryRows = notes
      .split("## Summary table")[1]
      .split(/\r?\n/)
      .filter((line) => line.startsWith("|"))
      .slice(2)
      .map((line) =>
        line
          .split("|")
          .slice(1, 3)
          .map((cell) => cell.trim()),
      );
    const renderedFees = await rows.evaluateAll((elements) =>
      elements.map((row) =>
        [...row.cells].slice(0, 2).map((cell) => cell.textContent.trim()),
      ),
    );
    expect(renderedFees).toEqual(summaryRows);
    expect(notes.split(/\r?\n/)).toContain(
      await page.locator("#cost-workload").textContent(),
    );
  }
  if (screenshots && testInfo.project.name === "desktop") {
    await page.screenshot({
      path: join(screenshots, "demo-screenshot-open.png"),
      fullPage: true,
      scale: "css",
    });
  }
});

test("the source ZIP and recorded run download from the page", async ({
  page,
}) => {
  await page.goto("/");
  const source = page.waitForEvent("download");
  await page.getByRole("link", { name: "Source ZIP" }).click();
  const zip = await source;
  expect(zip.suggestedFilename()).toBe("squeeze-null-result.zip");
  const files = unzipSync(await readFile(await zip.path()));
  for (const path of [
    "README.md",
    "src/server.mjs",
    "public/alt-costs.js",
    "recordings/historical-run.json",
  ]) {
    expect(files[`squeeze-null-result/${path}`]).toBeDefined();
  }
  const recording = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download run" }).click();
  const run = await recording;
  expect(run.suggestedFilename()).toBe("squeeze-null-result-run.json");
  const json = await readFile(await run.path());
  expect(json).toEqual(
    Buffer.from(files["squeeze-null-result/recordings/historical-run.json"]),
  );
  expect(JSON.parse(json).metadata.kind).toBe("public-rpc");
});
