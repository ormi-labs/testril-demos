import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test as base, expect } from "@playwright/test";
import { unzipSync } from "fflate";
import { asOf, sources } from "../public/alt-costs.js";

const expectedRows = [
  [
    "Testril",
    "≈ $1 cold / ≈ $0.10 cached (est.)",
    "Minutes, one MCP query",
    "Dynamic pricing estimate; live recording pending",
  ],
  [
    "Subgraph (The Graph)",
    "$25-75/mo (Ormi Subgraphs)",
    "Minutes",
    "Tracks Public Allocator only — curator moves missing, can't run this test",
  ],
  [
    "Dune",
    "$75/mo (Analyst)",
    "Custom hourly-state SQL",
    "Decoded event listings; credit use unknown",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy ≈ $3.50; QuickNode $49/mo Build",
    "Hours + custom code",
    "Log limits rule out QuickNode trial",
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
  await expect(page.locator("main h2")).toHaveText([
    "Hypothesis",
    "Conclusion",
    "Costs",
  ]);
  await expect(page.locator("#hypothesis em")).toHaveText(
    "We believed that curators withdrawing liquidity from their pools would be a better early warning of a market freeze than utilization percentage.",
  );
  await expect(page.locator("#hypothesis")).toHaveText(
    "We believed that curators withdrawing liquidity from their pools would be a better early warning of a market freeze than utilization percentage.",
  );
  await expect(page.locator("#hypothesis-method")).toHaveText(
    "We used Testril to test this hypothesis. It was quick, and it was cheap.",
  );
  expect(
    await page.evaluate(
      () =>
        document.querySelector("#hypothesis-method").getBoundingClientRect()
          .top >=
        document.querySelector("#hypothesis").getBoundingClientRect().bottom,
    ),
  ).toBe(true);
  await expect(page.getByText("hypothesis was wrong")).toHaveCount(0);
  const verdict = page.locator(".verdict p em");
  await expect(verdict).toHaveText(
    "Watching curators was not a better signal than utilization percentage.",
  );
  for (const emphasis of [page.locator("#hypothesis em"), verdict]) {
    expect(
      await emphasis.evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.fontStyle, style.fontWeight];
      }),
    ).toEqual(["italic", "400"]);
  }
  await expect(page.locator("main strong, main b")).toHaveCount(0);
  expect(
    await verdict.evaluate((node) => getComputedStyle(node).fontSize),
  ).toBe(
    await page
      .locator("#hypothesis")
      .evaluate((node) => getComputedStyle(node).fontSize),
  );
  for (const [label, curator, alarm] of [
    ["Stream/Elixir · Nov 2025", "6 / 20", "11 / 20"],
    ["Resolv · Mar 2026", "3 / 17", "3 / 17"],
    ["Dec 2026 crash", "0 / 4", "3 / 4"],
  ]) {
    const chart = page.getByRole("img", {
      name: `${label}. Curators ${curator}. Utilization ≥ 95% ${alarm}.`,
    });
    await expect(chart).toBeVisible();
    await expect(chart.locator("xpath=..").locator(".bar-label")).toHaveText([
      curator,
      alarm,
    ]);
  }
  const overall = page.getByRole("img", {
    name: "Overall. Curators 9/45 (20%). Utilization ≥ 95% 17/45 (38%).",
  });
  await expect(overall).toBeVisible();
  await expect(overall.locator("xpath=..").locator(".bar-label")).toHaveText([
    "9/45 (20%)",
    "17/45 (38%)",
  ]);
  await expect(page.locator(".chart svg")).toHaveCount(4);
  await expect(page.locator("#chart-title")).toHaveText("Freezes predicted");
  await expect(page.locator(".overall h3")).toHaveText("Overall");
  await expect(page.locator(".overall .event-total")).toHaveText("45 freezes");
  // The card title is bigger than the subplot titles.
  const fontSize = (selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(await fontSize("#chart-title")).toBeGreaterThan(
    await fontSize(".event h3"),
  );
  // Subplot titles, subtitles, baselines and label sizes line up.
  const layout = await page.evaluate(() => {
    const box = (node) => node.getBoundingClientRect();
    const style = (node) => getComputedStyle(node);
    const heads = [...document.querySelectorAll(".event h3, .overall h3")];
    return {
      headTops: heads.map((node) => Math.round(box(node).top)),
      headStyles: heads.map(
        (node) => `${style(node).fontSize}/${style(node).fontWeight}`,
      ),
      subtitleTops: [...document.querySelectorAll(".event-total")].map((node) =>
        Math.round(box(node).top),
      ),
      baselines: [...document.querySelectorAll(".chart .axis")].map((node) =>
        Math.round(box(node).top),
      ),
      labelSizes: [
        ...new Set(
          [...document.querySelectorAll(".bar-label")].map(
            (node) => style(node).fontSize,
          ),
        ),
      ],
      costsGap:
        box(document.querySelector("#background")).top -
        box(document.querySelector(".costs")).bottom,
    };
  });
  expect(layout.labelSizes).toHaveLength(1);
  expect(layout.costsGap).toBeGreaterThanOrEqual(20);
  if (testInfo.project.name === "desktop") {
    expect(new Set(layout.headTops).size).toBe(1);
    expect(new Set(layout.headStyles).size).toBe(1);
    expect(new Set(layout.subtitleTops).size).toBe(1);
    expect(new Set(layout.baselines).size).toBe(1);
  } else {
    expect(new Set(layout.baselines.slice(0, 3)).size).toBe(1);
    expect(new Set(layout.subtitleTops.slice(0, 3)).size).toBe(1);
  }
  await expect(page.getByText(/freezes caught/i)).toHaveCount(0);
  await expect(page.locator(".chart-legend .legend")).toHaveText([
    "Curators",
    "Utilization ≥ 95%",
  ]);
  const legendBelowBars = await page.evaluate(() => {
    const bars = [...document.querySelectorAll(".chart svg")].map(
      (node) => node.getBoundingClientRect().bottom,
    );
    return (
      document.querySelector(".chart-legend").getBoundingClientRect().top >=
      Math.max(...bars)
    );
  });
  expect(legendBelowBars).toBe(true);
  expect(
    await page.evaluate(() => /stage\s*0b/i.test(document.body.textContent)),
  ).toBe(false);
  await expect(page.getByText("Quiet alerts per market-month")).toHaveCount(0);
  await expect(
    page.getByText(
      "Historical backtest from public-RPC data (14 Dec 2026); live Testril recording pending.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Curators predicted 20.0% of freezes"),
  ).toBeHidden();
  await expect(page.getByText("DIY")).toHaveCount(0);
  const rows = page.locator("#cost-rows tr");
  await expect(rows).toHaveCount(4);
  for (const [index, expected] of expectedRows.entries()) {
    const row = rows.nth(index);
    await expect(row.locator("th, td")).toHaveText(expected);
  }
  await expect(page.locator("details")).toHaveCount(3);
  await expect(page.locator("details > summary")).toHaveText([
    "Background",
    "Methodology",
    "Sources & Assumptions",
  ]);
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

  await page.locator("summary", { hasText: "Background" }).click();
  const background = page.locator("#background");
  await expect(background.getByRole("heading", { level: 3 })).toHaveText([
    "What is Morpho?",
    "What is a freeze?",
    "How we tested our hypothesis",
  ]);
  await page.locator("summary", { hasText: "Methodology" }).click();
  for (const sentence of [
    "Curators predicted 20.0% of freezes (needed 30%).",
    "Alerts were right 10.1% vs 25.7%.",
    "Quiet-market alerts: 1.37 vs 1.16 per market-month.",
    "W6 Dec 2026 crash 0 vs 3 of 4.",
    "45 freezes cluster in a few events. Aave was outside scope.",
    "Market-month: one market over 30 days.",
  ]) {
    await expect(page.locator("#methodology")).toContainText(sentence);
  }
  await expect(page.locator("#windows")).toContainText(
    "W4 Stream/Elixir · Nov 2025 (blocks 23,622,239–23,822,302)",
  );
  await page.locator("summary", { hasText: "Sources & Assumptions" }).click();
  await expect(page.locator("details[open]")).toHaveCount(3);
  await expect(page.locator("#cost-sources .scenarios tbody td")).toHaveText([
    "≈ $1,033",
    "≈ $1",
    "≈ $1.78",
    "≈ $0.10",
  ]);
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
  const metadata = JSON.parse(json).metadata;
  expect(metadata.kind).toBe("public-rpc");
  expect(metadata.label).toBe(
    "Computed from public-RPC data (historical backtest, 14 Dec 2026), pending a Testril-recorded run.",
  );
});
