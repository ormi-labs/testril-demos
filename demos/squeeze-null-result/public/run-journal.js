import { failure } from "../src/errors.mjs";

const key = "testril:squeeze-null-result:journal";
export const runLock = "testril:squeeze-null-result:run";

export function savedStatus() {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved === null) return { pending: null, payments: [] };
    if (!Object.hasOwn(saved, "pending") || !Array.isArray(saved.payments))
      throw new Error();
    return saved;
  } catch {
    throw failure("STATE_UNAVAILABLE");
  }
}

export function saveStatus(status) {
  try {
    localStorage.setItem(key, JSON.stringify(status));
  } catch {
    throw failure("STATE_UNAVAILABLE");
  }
}

export function saveIntent(pending, settled) {
  const saved = savedStatus();
  if (pending && saved.pending) throw failure("STATE_UNAVAILABLE");
  saveStatus({
    pending,
    payments: settled
      ? [...saved.payments.slice(-49), settled]
      : saved.payments,
  });
}

export function discardAttempt() {
  const { pending } = savedStatus();
  if (pending) saveIntent(null, { ...pending, status: "discarded" });
}
