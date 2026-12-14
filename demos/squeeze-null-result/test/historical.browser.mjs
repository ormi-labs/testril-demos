import { test, expect } from "@playwright/test";

test("Historical Run fits the viewport and the wallet run ships disabled", async ({
  page,
}, testInfo) => {
  let providerCalls = 0;
  await page.route("**/mcp", (route) => {
    providerCalls++;
    return route.abort();
  });
  await page.goto("/");
  const historical = page.getByRole("tab", { name: "Historical Run" });
  const wallet = page.getByRole("tab", { name: "Run with your Wallet" });
  await expect(historical).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("img", {
      name: "Precision. L2 curator 10.1%. Matched naive 25.7%.",
    }),
  ).toBeVisible();
  await expect(page.locator("details[open]")).toHaveCount(0);
  const sizes = await page.evaluate(() => {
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
    const words = visible
      .join(" ")
      .split(/\s+/)
      .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
    return {
      words,
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    };
  });
  expect(sizes.width).toBeLessThanOrEqual(page.viewportSize().width);
  expect(sizes.words).toBeLessThanOrEqual(120);
  console.log(`${testInfo.project.name}: ${sizes.words} visible words`);
  if (process.env.SQUEEZE_SCREENSHOTS) {
    const suffix = testInfo.project.name === "mobile" ? "-mobile" : "";
    await page.screenshot({
      path: `${process.env.SQUEEZE_SCREENSHOTS}/demo-screenshot${suffix}.png`,
      scale: "css",
    });
  }
  expect(sizes.height).toBeLessThanOrEqual(page.viewportSize().height);
  await historical.focus();
  await page.keyboard.press("ArrowRight");
  await expect(wallet).toBeFocused();
  await expect(wallet).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Run it with my wallet" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Available once dynamic pricing is live."),
  ).toBeVisible();
  await page.keyboard.press("Home");
  await expect(historical).toBeFocused();
  await expect(historical).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(wallet).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(historical).toBeFocused();
  expect(providerCalls).toBe(0);
});
