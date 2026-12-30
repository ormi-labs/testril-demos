import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { describeFailure } from "../src/errors.mjs";
import { fetchRows, newRun, readParts } from "../src/fetch.mjs";
import { transferBinds } from "../src/report.mjs";
import { fakeTestril, materializeAtoms, readAtoms } from "./fake-testril.mjs";
import { connectVisitor, runKey, visitorWallet } from "./visitor.mjs";

const binds = [
  {
    name: "usdc-edges",
    function_slug: "erc20.transfer_edges",
    chain_id: 1,
    params: { token_address: `0x${"a".repeat(40)}` },
    window: {
      from_time: "2026-11-01T00:00:00Z",
      to_time: "2026-11-01T02:30:00Z",
    },
    read: { chunk_hours: 1 },
  },
  {
    name: "supply",
    function_slug: "erc20.token_supply",
    chain_id: 1,
    params: { tokens: [`0x${"b".repeat(40)}`], by: "day" },
    window: {
      from_time: "2026-10-12T00:00:00Z",
      to_time: "2026-11-02T00:00:00Z",
    },
  },
  {
    name: "ens-vitalik",
    function_slug: "ens.primary_name",
    chain_id: 1,
    params: { address: `0x${"c".repeat(40)}` },
    window: {
      from_time: "2026-11-01T23:55:00Z",
      to_time: "2026-11-02T00:00:00Z",
    },
  },
];

test("a fetch asks the wallet for one deposit, pays every call with the run key, reports job progress and keeps every row", async () => {
  const fake = fakeTestril({
    indexed: ["erc20.token_supply"],
    busy: [{ function_slug: "ens.primary_name", job_id: "job:7" }],
  });
  const wallet = visitorWallet();
  const testril = await connectVisitor(await fake.listen(), wallet);
  const run = newRun(binds);
  const seen = [];
  const watched = {
    call: (tool, args) => {
      seen.push({ ...run.binds[0] });
      return testril.call(tool, args);
    },
  };
  let fetched;
  try {
    fetched = await fetchRows({ binds, testril: watched, run, pollMs: 1 });
  } finally {
    await testril.close();
    await fake.close();
  }

  const { rows, reads } = fetched;
  assert.deepEqual(
    rows["usdc-edges"].map((row) => row.block),
    Array.from({ length: 750 }, (_, i) => 26316189 + i),
  );
  assert.deepEqual(rows.supply, [{ day: "2026-10-12" }]);
  assert.equal(rows["ens-vitalik"].length, 25);

  assert.deepEqual(reads["usdc-edges"], [
    {
      from_time: "2026-11-01T00:00:00Z",
      to_time: "2026-11-01T01:00:00Z",
      from_block: 26316189,
      to_block: 26316489,
      count: 300,
      pages: 1,
    },
    {
      from_time: "2026-11-01T01:00:00Z",
      to_time: "2026-11-01T02:00:00Z",
      from_block: 26316489,
      to_block: 26316789,
      count: 300,
      pages: 1,
    },
    {
      from_time: "2026-11-01T02:00:00Z",
      to_time: "2026-11-01T02:30:00Z",
      from_block: 26316789,
      to_block: 26316939,
      count: 150,
      pages: 1,
    },
  ]);
  assert.deepEqual(reads.supply, [
    {
      from_time: "2026-10-12T00:00:00Z",
      to_time: "2026-11-02T00:00:00Z",
      from_block: 26316189 - 20 * 7200,
      to_block: 26316189 + 7200,
      count: 1,
      pages: 1,
    },
  ]);

  assert.ok(
    seen.some(
      (p) =>
        p.step === "indexing" &&
        p.done === 375 &&
        p.total === 750 &&
        p.unit === "steps",
    ),
  );
  assert.deepEqual(
    run.binds.map((p) => [p.name, p.step, p.jobId, p.done, p.total]),
    [
      ["usdc-edges", "done", "job:1", 3, 3],
      ["supply", "done", null, 1, 1],
      ["ens-vitalik", "done", "job:7", 1, 1],
    ],
  );

  const edgeReads = fake.calls.filter(
    (c) =>
      c.paid &&
      c.tool === "read" &&
      c.args.bound_function_id.startsWith("sha256:erc20.transfer_edges"),
  );
  assert.deepEqual(
    edgeReads.map((c) => [c.args.from_time, c.args.to_time]),
    [
      ["2026-11-01T00:00:00Z", "2026-11-01T01:00:00Z"],
      ["2026-11-01T01:00:00Z", "2026-11-01T02:00:00Z"],
      ["2026-11-01T02:00:00Z", "2026-11-01T02:30:00Z"],
    ],
  );
  assert.deepEqual(
    fake.charges.map((c) => [c.tool, c.amount]),
    [
      ["materialize", materializeAtoms],
      ["read", readAtoms],
      ["read", readAtoms],
      ["read", readAtoms],
      ["read", readAtoms],
      ["read", readAtoms],
    ],
  );
  assert.equal(run.spentAtoms, String(materializeAtoms + 5 * readAtoms));
  assert.deepEqual(wallet.signed, ["ReceiveWithAuthorization"]);
  assert.deepEqual(
    fake.payments.map((p) => [p.type, p.payer, p.signer]),
    fake.charges.map((_, i) => [
      i === 0 ? "deposit" : "voucher",
      wallet.address,
      privateKeyToAccount(runKey).address,
    ]),
  );
});

test("after another job's refusal the window is asked for again before reading", async () => {
  const fake = fakeTestril({
    busy: [
      { function_slug: "ens.primary_name", job_id: "job:7", partial: true },
    ],
  });
  const testril = await connectVisitor(await fake.listen());
  const bind = { ...binds[2], window: { from_block: 100, to_block: 160 } };
  const run = newRun([bind]);
  let fetched;
  try {
    fetched = await fetchRows({ binds: [bind], testril, run, pollMs: 1 });
  } finally {
    await testril.close();
    await fake.close();
  }

  assert.equal(fetched.rows["ens-vitalik"].length, 60);
  assert.deepEqual(fetched.reads["ens-vitalik"], [
    { from_block: 100, to_block: 160, count: 60, pages: 1 },
  ]);
  assert.equal(run.binds[0].jobId, "job:2");
  assert.deepEqual(
    fake.charges.map((c) => [c.tool, c.amount]),
    [
      ["materialize", materializeAtoms],
      ["read", readAtoms],
    ],
  );
});

test("a window over a day-bound function must start and end on a UTC day start", async () => {
  const fake = fakeTestril({});
  const testril = await connectVisitor(await fake.listen());
  const bind = {
    ...binds[1],
    window: {
      from_time: "2026-10-12T00:30:00Z",
      to_time: "2026-11-02T00:00:00Z",
    },
  };
  try {
    await assert.rejects(
      fetchRows({ binds: [bind], testril, run: newRun([bind]), pollMs: 1 }),
      (error) =>
        assert.deepEqual(describeFailure(error), {
          code: "PROVIDER_REFUSED",
          details: {
            provider: "testril",
            operation: "materialize",
            kind: "invalid_params",
          },
        }) ?? true,
    );
  } finally {
    await testril.close();
    await fake.close();
  }
});

test("a materialize refused because another visitor's job took part of its window is asked again, then read", async () => {
  const fake = fakeTestril({ holesTaken: ["ens.primary_name"] });
  const testril = await connectVisitor(await fake.listen());
  const bind = { ...binds[2], window: { from_block: 100, to_block: 160 } };
  const run = newRun([bind]);
  let fetched;
  try {
    fetched = await fetchRows({ binds: [bind], testril, run, pollMs: 1 });
  } finally {
    await testril.close();
    await fake.close();
  }

  assert.equal(fetched.rows["ens-vitalik"].length, 60);
  assert.deepEqual(
    fake.calls.filter((c) => c.tool === "materialize").map((c) => c.paid),
    [false, true, false],
  );
  assert.deepEqual(
    fake.charges.map((c) => [c.tool, c.amount]),
    [["read", readAtoms]],
  );
  assert.equal(run.spentAtoms, String(readAtoms));
});

async function pagedFetch(options, bind = pagedBind) {
  const fake = fakeTestril(options);
  const testril = await connectVisitor(await fake.listen());
  const run = newRun([bind]);
  try {
    return {
      fake,
      run,
      fetched: await fetchRows({ binds: [bind], testril, run, pollMs: 1 }),
    };
  } catch (error) {
    return { fake, run, error };
  } finally {
    await testril.close();
    await fake.close();
  }
}
const pagedBind = { ...binds[2], window: { from_block: 100, to_block: 160 } };

test("a multi-page read follows the cursor to the end, keeps row order, charges every page and reports its pages", async () => {
  const { fake, run, fetched, error } = await pagedFetch({ pageSize: 25 });
  assert.equal(error, undefined);
  assert.deepEqual(
    fetched.rows["ens-vitalik"].map((row) => row.block),
    Array.from({ length: 60 }, (_, i) => 100 + i),
  );
  assert.deepEqual(fetched.reads["ens-vitalik"], [
    { from_block: 100, to_block: 160, count: 60, pages: 3 },
  ]);
  assert.deepEqual(
    fake.calls
      .filter((c) => c.tool === "read" && c.paid)
      .map((c) => c.args.cursor),
    [undefined, "page:2", "page:3"],
  );
  assert.equal(run.spentAtoms, String(materializeAtoms + 3 * readAtoms));
  assert.equal(run.binds[0].pages, 3);
});

for (const fault of ["repeat", "number", "endless"]) {
  test(`a ${fault} cursor stops the fetch and keeps the settled charges`, async () => {
    const { run, error } = await pagedFetch({
      pageSize: 10,
      cursorFault: fault,
    });
    assert.deepEqual(describeFailure(error), {
      code: "PROVIDER_INVALID_RESPONSE",
      details: { provider: "testril", operation: "read" },
    });
    assert.ok(BigInt(run.spentAtoms) >= BigInt(materializeAtoms + readAtoms));
  });
}

test("a window that moves between pages is refused", async () => {
  const { error } = await pagedFetch({ pageSize: 10, cursorFault: "moving" });
  assert.equal(describeFailure(error).code, "PROVIDER_INVALID_RESPONSE");
});

test("12-hour chunking makes four reads per transfer bind", () => {
  const bind = transferBinds[0];
  assert.equal(readParts(bind.window, bind.read).length, 4);
});
