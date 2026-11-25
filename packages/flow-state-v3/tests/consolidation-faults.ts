import type { Fault } from "./faults.ts";

/**
 * Wrong runtimes around one owner of each fact: a start that does not adopt, a boot that unparks
 * its own rows, an owed row never queued, a lane's record kept on disk, a forget that keeps its
 * owed rows, a batch per identity, or a second batch out; each planted alone like the runtime's
 * other faults.
 */
export const consolidationFaults: ReadonlyArray<Fault> = [
  {
    name: "adopted-ending-late",
    tests: ["tests/actors/lane-keeping.test.ts"],
    says: "a start keeps an adopted head's dead owner, so its later ending is routed late",
    rule: "Turn I26",
    edits: [
      {
        file: "src/core/ledger.ts",
        find: '          owner: OwnedBy.$is("Scope")(lane.head.owner) ? lane.head.owner : OwnedBy.Root(),',
        replace: "          owner: lane.head.owner,",
      },
    ],
  },
  {
    name: "boot-unparks",
    tests: ["tests/actors/runtime-disposal.test.ts"],
    says: "a boot reports its decoded Waiting rows Unparked itself, before any start",
    rule: "Actors R10",
    edits: [
      {
        file: "src/core/ledger.ts",
        find: "      setRows(row.actor, [...rowsOf(tx.world().owed, row.actor), row]);\n",
        replace:
          "      setRows(row.actor, [...rowsOf(tx.world().owed, row.actor), row]);\n\n      if (!kept) tx.act(Act.RowQueued({ row }));\n",
      },
    ],
  },
  {
    name: "owed-row-never-queued",
    tests: ["tests/stories/fake.test.ts", "tests/write-lanes/payment-endings.test.ts"],
    says: "a live ending's row is Queued with no mail reference, so it sits unsaved past its step",
    rule: "WriteAhead I20",
    edits: [
      {
        file: "src/core/ledger.ts",
        find: "      tx.enqueue(Mail.Ending({ actor: row.actor, id: row.id }));",
        replace: "      void Mail;",
      },
    ],
  },
  {
    name: "rows-dropped-outside-ledger",
    tests: ["tests/actors/runtime-life.test.ts"],
    says: "a forget leaves the identity's owed rows open instead of closing them in the ledger",
    rule: "Actors R21",
    edits: [
      {
        file: "src/core/incarnations.ts",
        find: "    ledger.suspend(actor, forgetting);",
        replace: "    if (!forgetting) ledger.suspend(actor, false);",
      },
    ],
  },
  {
    name: "one-identity-per-batch",
    tests: ["tests/write-lanes/write-ahead-scope.test.ts"],
    says: "a capture's batch holds only the first marked identity's records",
    rule: "WriteAhead I23",
    edits: [
      {
        file: "src/core/persist.ts",
        find: "    const writes = went.flatMap((w) => w.writes);",
        replace: "    const writes = went.slice(0, 1).flatMap((w) => w.writes);",
      },
    ],
  },
  {
    name: "two-batches-out",
    tests: ["tests/host/edge-table.test.ts"],
    says: "a shown page's mark issues a batch behind one in flight at once, not at its due time",
    rule: "Host I8",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "        Out: (out) =>\n          page.hidden\n            ? issue(waitingIn(out, { marked: true }), out.flying, out.hiddenRetried)",
        replace:
          "        Out: (out) =>\n          page.hidden || true\n            ? issue(waitingIn(out, { marked: true }), out.flying, out.hiddenRetried)",
      },
    ],
  },
];
