import test from "node:test";
import assert from "node:assert/strict";
import { canonicalUsdc, parseUsdc } from "../public/amounts.js";

test("parseUsdc accepts a leading or trailing decimal point and six-decimal USDC", () => {
  assert.equal(parseUsdc(".1"), "100000");
  assert.equal(parseUsdc("0.1"), "100000");
  assert.equal(parseUsdc(".10"), "100000");
  assert.equal(parseUsdc("1."), "1000000");
  assert.equal(parseUsdc("1"), "1000000");
  assert.equal(parseUsdc("1.0"), "1000000");
  assert.equal(parseUsdc("0.000001"), "1");
  assert.equal(parseUsdc(".000001"), "1");
  assert.equal(parseUsdc("1.000000"), "1000000");
  assert.equal(parseUsdc("0."), "0");
  assert.equal(parseUsdc(".0"), "0");
  assert.equal(parseUsdc(" 0.25 "), "250000");
});

test("parseUsdc rejects malformed or over-precise amounts", () => {
  for (const amount of [
    "",
    ".",
    "abc",
    "-0.1",
    "+0.1",
    "1e-1",
    "1.0000001",
    ".0000001",
    "0.1.2",
    "1..0",
    "0x1",
  ])
    assert.throws(
      () => parseUsdc(amount),
      /Use a USDC amount with up to six decimal places/,
    );
});

test("canonicalUsdc normalises accepted amounts without grouping separators", () => {
  assert.equal(canonicalUsdc(".1"), "0.1");
  assert.equal(canonicalUsdc(".10"), "0.1");
  assert.equal(canonicalUsdc("1."), "1");
  assert.equal(canonicalUsdc("1.0"), "1");
  assert.equal(canonicalUsdc("00.100000"), "0.1");
  assert.equal(canonicalUsdc("1000"), "1000");
  assert.equal(canonicalUsdc("1000.50"), "1000.5");
  assert.throws(
    () => canonicalUsdc("1.0000001"),
    /Use a USDC amount with up to six decimal places/,
  );
});
