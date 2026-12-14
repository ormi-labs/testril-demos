const messages = {
  INDEX_LAPSED: "The index has lapsed; this run would need re-indexing.",
  LIMIT_EXCEEDED: "The quote exceeds the run limit. Run stopped.",
  INVALID_PAYMENT_TERMS:
    "Unsupported payment terms. Switch to Base if your wallet is on another network.",
  WALLET_CANCELLED: "Wallet request cancelled.",
  WALLET_UNAVAILABLE: "Connect a wallet on Base to run this study.",
  STATE_UNAVAILABLE: "Payment status could not be saved. Run stopped.",
  INVALID_REQUEST: "Invalid study request.",
  TESTRIL_BINDING_REJECTED: "Testril refused the demo's binding.",
  PROVIDER_REFUSED: "Testril refused this operation.",
  PROVIDER_UNAVAILABLE: "Testril could not complete this request.",
  PROVIDER_INVALID_RESPONSE: "Testril returned an incomplete response.",
  PAYMENT_UNCERTAIN:
    "Payment status is unknown. Check your wallet before discarding this attempt.",
};
const bindingReasons = [
  "invalid_params",
  "function_not_found",
  "unsupported_chain",
];
const failures = new WeakMap();

export function failure(code, details = {}) {
  if (!Object.hasOwn(messages, code)) throw new Error("Unknown demo failure");
  const error = new Error(messages[code]);
  failures.set(error, { code, details });
  return error;
}

export function describeFailure(error) {
  return (typeof error === "object" && error !== null) ||
    typeof error === "function"
    ? failures.get(error)
    : undefined;
}

export function refusal(answer, operation, functionSlug) {
  if (answer.x402Version !== undefined)
    return failure("PAYMENT_UNCERTAIN", { provider: "testril", operation });
  if (operation === "bind")
    return failure("TESTRIL_BINDING_REJECTED", {
      functionSlug,
      reason: bindingReasons.includes(answer.kind) ? answer.kind : "unknown",
    });
  return failure("PROVIDER_REFUSED", {
    provider: "testril",
    operation,
    kind: [
      "invalid_params",
      "state",
      "range_unavailable",
      "payment_required",
    ].includes(answer.kind ?? answer.error)
      ? (answer.kind ?? answer.error)
      : "unknown",
  });
}
