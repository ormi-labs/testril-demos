// Three decimals, but amounts under $0.001 keep their digits so a tiny paid
// run never reads $0.000. The exact atoms stay in Sources and payment details.
export function shownUsd(atoms) {
  const micro = BigInt(atoms);
  const digits =
    micro < 1000n
      ? micro.toString().padStart(6, "0")
      : (((micro + 500n) / 1000n) * 1000n).toString().padStart(6, "0");
  const whole = digits.slice(0, -6) || "0";
  return `$${whole}.${digits.slice(-6).replace(/(?<=\d\d)0+$/, "")}`;
}
