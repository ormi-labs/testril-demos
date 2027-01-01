import { asOf, costs, sources } from "../public/costs.js";
import { shownUsd } from "./usd.mjs";

const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const recordingUrl = "recordings/historical-run.json";

// Static copies of what app.js renders from the recorded run, so the raw HTML
// carries the answer. app.js replaces each region with identical content.
export function regions(recording) {
  const { view, checks } = recording.report;
  const metric = (label, value, note) =>
    `<div><span class="label">${label}</span><strong>${escape(value)}</strong>${
      note ? `<span>${escape(note)}</span>` : ""
    }</div>`;
  return {
    fees: shownUsd(recording.spentAtoms),
    headline: [
      metric("LOWEST PRICE", view.lowest.price, view.lowest.hour),
      metric("PEAK NET BURN", view.peakBurn.amount, view.peakBurn.hour),
      metric("USDC BURNED", view.burned),
      metric("USDC MINTED", view.minted),
    ].join(""),
    burners: view.burners
      .map(
        (burner) =>
          `<tr><td>${escape(burner.address)}</td><td>${escape(burner.share)}</td><td>${escape(burner.amount)}</td></tr>`,
      )
      .join(""),
    checksSummary: `✓ Cross-check passed (${checks.passed.length})`,
    checks: checks.passed.map((text) => `<li>✓ ${escape(text)}</li>`).join(""),
    costRows: costs
      .map(([approach, fees, effort, catchText]) => {
        const feesCell =
          approach === "Testril"
            ? `<td id="testril-fees">${escape(shownUsd(recording.spentAtoms))}</td>`
            : `<td>${escape(fees)}</td>`;
        return `<tr><th scope="row">${escape(approach)}</th>${feesCell}<td>${escape(effort)}</td><td>${escape(catchText)}</td></tr>`;
      })
      .join(""),
    sources: sources
      .map(([label, url]) => {
        const historical = url === recordingUrl ? " data-historical" : "";
        return `<li${historical}><a href="${escape(url)}">${escape(label)}</a> · checked ${asOf}</li>`;
      })
      .join(""),
  };
}

export function prerender(html, recording) {
  const filled = regions(recording);
  return html.replace(
    /<!--static:(\w+)-->[\s\S]*?<!--\/static:\1-->/g,
    (_, name) => `<!--static:${name}-->${filled[name]}<!--/static:${name}-->`,
  );
}
