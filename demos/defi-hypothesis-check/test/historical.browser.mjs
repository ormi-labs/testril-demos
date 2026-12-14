import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test as base, expect } from "@playwright/test";
import { unzipSync } from "fflate";
import { asOf, sources } from "../public/alt-costs.js";

const expectedRows = [
  [
    "Subgraph on The Graph",
    "≈ $0 estimate, hourly state only",
    "Minutes",
    "Tracks Public Allocator moves only. Curator moves are missing.",
  ],
  [
    "Dune",
    "$75/month estimate (Analyst)",
    "Hourly-state SQL",
    "Decoded event listings. Credit use unknown.",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy ≈ $3.5 ($0.7–$7). QuickNode ≈ 5.7M credits on Build ($49/month). Estimates.",
    "Hours plus code",
    "Log limits rule out QuickNode’s trial.",
  ],
  [
    "DIY (free public RPCs)",
    "$0 estimate",
    "2 passes, ~3,900 Python lines, 1.3 GB cache",
    "429 retries across five free RPCs.",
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
  await expect(page).toHaveTitle("DeFi Hypothesis Check");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "DeFi Hypothesis Check",
  );
  await expect(page.locator("#hypothesis")).toHaveText(
    "We believed that curators withdrawing liquidity from their pools would be a better early warning of a market freeze than utilization percentage. We used Testril to test this hypothesis. It was quick, and it was cheap. In the end, we found our hypothesis was wrong.",
  );
  const background = page.getByRole("region", { name: "Background" });
  await expect(background.getByRole("heading", { level: 3 })).toHaveText([
    "What is Morpho?",
    "What is a freeze?",
    "How we tested our hypothesis",
  ]);
  await expect(
    page.getByRole("heading", {
      name: "Conclusion: watching curators was not a better signal than utilization percentage.",
      exact: true,
    }),
  ).toBeVisible();
  for (const [label, curator, alarm] of [
    ["Alerts that were right", "10.1%", "25.7%"],
    ["Freezes caught", "20.0%", "37.8%"],
    ["Edge over chance", "2.04×", "5.22×"],
    ["Quiet alerts per market-month", "1.37", "1.16"],
  ]) {
    await expect(
      page.getByRole("img", {
        name: `${label}. Curators ${curator}. Utilization ≥ 95% ${alarm}.`,
      }),
    ).toBeVisible();
  }
  for (const sentence of [
    "Curators caught 20.0% of freezes (needed 30%). Alerts were right 10.1% vs 25.7%. The edge over chance was 2.04× vs 5.22× (0.39×, needed 1.5×). Quiet-market alerts: 1.37 vs 1.16 per market-month.",
    "Stage 0b (14 Dec 2026) used public-RPC data. Testril recording pending.",
    "45 freezes cluster in a few events. Aave was outside scope.",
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
  expect(words).toBeLessThanOrEqual(366);
  const screenshots = process.env.HYPOTHESIS_SCREENSHOTS;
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
  if (process.env.HYPOTHESIS_ALT_COSTS) {
    const notes = await readFile(process.env.HYPOTHESIS_ALT_COSTS, "utf8");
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
  expect(zip.suggestedFilename()).toBe("defi-hypothesis-check.zip");
  const files = unzipSync(await readFile(await zip.path()));
  for (const path of [
    "README.md",
    "src/server.mjs",
    "public/alt-costs.js",
    "recordings/historical-run.json",
  ]) {
    expect(files[`defi-hypothesis-check/${path}`]).toBeDefined();
  }
  const recording = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download run" }).click();
  const run = await recording;
  expect(run.suggestedFilename()).toBe("defi-hypothesis-check-run.json");
  const json = await readFile(await run.path());
  expect(json).toEqual(
    Buffer.from(files["defi-hypothesis-check/recordings/historical-run.json"]),
  );
  expect(JSON.parse(json).metadata.kind).toBe("public-rpc");
});
