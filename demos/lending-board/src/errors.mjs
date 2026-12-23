const messages = {
  TESTRIL_BINDING_REJECTED: "Testril refused the demo's binding.",
  PROVIDER_REFUSED: "Testril refused this operation.",
  PROVIDER_UNAVAILABLE: "Testril could not complete this request.",
  PROVIDER_INVALID_RESPONSE: "Testril answered more rows than one read holds.",
  PAYMENT_UNCERTAIN:
    "Testril still asks payment after the wallet paid. Check the wallet before pressing again.",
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
    kind: answer.kind ?? answer.error ?? answer.outcome,
  });
}
