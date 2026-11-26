import type { Fault } from "./faults.ts";

/**
 * Wrong runtimes for write-ahead: a send or a batch that does not wait for the store, a record a
 * step changed and did not write, a capture that skips, forgets or answers what it should carry,
 * that undercounts its re-send or serves mail, a refusal that strands marked records, a
 * cancelled bootstrap that fails as its service did, a commit promoted after the store closed that
 * is sent unacknowledged, and an instance's lane whose subject a start drops.
 */
export const writeAheadFaults: ReadonlyArray<Fault> = [
  {
    name: "acknowledged-before-landing",
    tests: ["tests/stories/storage.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "the edge answers a batch's tickets landed as it issues the batch",
    rule: "WriteAhead I15",
    edits: [
      {
        file: "src/host/edge.ts",
        find: "      issued += 1;\n      work.fork(",
        replace:
          "      issued += 1;\n      for (const t of carried) options.answered(t.id, true);\n      work.fork(",
      },
    ],
  },
  {
    name: "batch-never-out",
    tests: ["tests/host/edge-table.test.ts"],
    says: "an issued batch is not kept in flight, so its answer finds no head and its tickets are never answered",
    rule: "Host I8",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "      flying: [...flying, { tickets: waiting.tickets, marks: carried, captured: false }],",
        replace: "      flying,",
      },
    ],
  },
  {
    name: "refused-capture-left-in-flight",
    tests: ["tests/write-lanes/write-ahead-records.test.ts"],
    says: "a re-send whose capture is refused stays Recapturing, its lane record in flight",
    rule: "WriteAhead R5",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "        setLane(at.id, { ...lane, head: { ...lane.head, phase: Phase.Held() } });\n        // Owed",
        replace: "        setLane(at.id, lane);\n        // Owed",
      },
    ],
  },
  {
    name: "start-keeps-lanes-unwritten",
    tests: ["tests/transfers/trace.test.ts"],
    says: "a start adopts its lanes without a write, so a head restored Held stays in flight on disk",
    rule: "WriteAhead R5",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "    for (const [id, lane] of tx.lanesOf(actor).toSorted(([a], [b]) => byCodeUnits(a, b)))\n      persistence.setLane(id, retargetedLane(lane, lane.actor));",
        replace:
          "    for (const [id, lane] of tx.lanesOf(actor).toSorted(([a], [b]) => byCodeUnits(a, b)))\n      persistence.sendLane(id, retargetedLane(lane, lane.actor));",
      },
    ],
  },
  {
    name: "refused-batch-waits",
    tests: ["tests/host/edge-table.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "a refused batch's records wait for the next accepted write, however long",
    rule: "WriteAhead I12",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "  return stay(\n    EdgePhase.Backoff({",
        replace: "  return stay(EdgePhase.Quiet()) ?? stay(\n    EdgePhase.Backoff({",
      },
    ],
  },
  {
    name: "capture-unmarks-withheld",
    tests: ["src/core/persist.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "a capture unmarks every key, a withheld identity's included, so its records are never written",
    rule: "WriteAhead I21",
    edits: [
      {
        file: "src/core/persist.ts",
        find: '      tx.replace("marked", new Map(held.flatMap((h) => h.keys)));',
        replace: '      tx.replace("marked", new Map());',
      },
    ],
  },
  {
    name: "firing-unwritten",
    tests: ["tests/write-lanes/write-ahead-records.test.ts"],
    says: "a schedule's firing drops it from the incarnation with no record write",
    rule: "WriteAhead I21",
    edits: [
      {
        file: "src/core/apply.ts",
        find: "          decided(current, schedules.firingSettled(current, firing, refusal)),",
        replace:
          "          ((n: Incarnation) => (tx.putIncarnation(n), n))(schedules.firingSettled(current, firing, refusal)),",
      },
    ],
  },
  {
    name: "heard-mailbox-row-kept-on-disk",
    tests: ["src/core/persist.test.ts"],
    says: "a row saved while in the mailbox is heard later with no owed write, so a reload hears it again",
    rule: "WriteAhead I22",
    edits: [
      {
        file: "src/core/ledger.ts",
        find: "    if (isSaved(row) || isSaved({ ...row, delivery }) || onRecord(row))",
        replace: "    if (isSaved(row) || isSaved({ ...row, delivery }))",
      },
    ],
  },
  {
    name: "end-while-withheld",
    tests: ["src/core/persist.test.ts", "tests/restore/unencodable.test.ts"],
    says: "a free actor whose actor record cannot encode ends at its grace",
    rule: "Actors R8",
    edits: [
      {
        file: "src/core/incarnations.ts",
        find: "    if (existing === undefined || !persistence.encodes(actor)) return;",
        replace: "    if (existing === undefined) return;",
      },
    ],
  },
  {
    name: "default-interval-zero",
    tests: ["tests/write-lanes/write-ahead-records.test.ts"],
    says: "a setup with no captureMs writes plain memory at once",
    rule: "WriteAhead I12",
    edits: [
      {
        file: "src/host/runtime.ts",
        find: "    captureMs: config.persistence?.captureMs ?? Duration.toMillis(RuntimeDefaults.captureInterval),",
        replace: "    captureMs: config.persistence?.captureMs ?? 0,",
      },
    ],
  },
  {
    name: "interval-debounced",
    tests: ["tests/host/edge-table.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "each new dirty record pushes the plain batch back a whole interval",
    rule: "WriteAhead I12",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "                EdgePhase.Marked({\n                  at: Math.min(at, page.now + page.interval),",
        replace:
          "                EdgePhase.Marked({\n                  at: page.now + page.interval,",
      },
    ],
  },
  {
    name: "cancelled-boot-fails-as-service",
    tests: ["tests/actors/life.test.ts"],
    says: "a bootstrap the disposal cancelled fails ready with its service's error",
    rule: "Actors T24",
    edits: [
      {
        file: "src/host/runtime.ts",
        find: "            onSome: ({ code }) =>\n              Effect.fail(",
        replace:
          "            onSome: ({ code }) =>\n              code.length > 0 ? Effect.fail(error) : Effect.fail(",
      },
    ],
  },
  {
    name: "capture-skips-marked-key",
    tests: ["src/core/persist.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "a capture leaves out the first marked key, so a record a step changed is never written",
    rule: "WriteAhead I21",
    edits: [
      {
        file: "src/core/persist.ts",
        find: "    for (const entry of new Map([...again, ...tx.world().marked])) {",
        replace:
          "    for (const entry of [...new Map([...again, ...tx.world().marked])].slice(1)) {",
      },
    ],
  },
  {
    name: "hide-does-nothing",
    tests: ["tests/host/hidden.test.ts", "tests/transfers/visibility.test.ts"],
    says: "a hidden page's listener issues nothing, so marked records wait for the capture interval",
    rule: "WriteAhead T5",
    edits: [
      {
        file: "src/host/edge.ts",
        find: '      step(why === "pagehide" ? Occasion.Pagehide() : Occasion.Hidden(), true);',
        replace: '      if (why === "pagehide") step(Occasion.Pagehide(), true);',
      },
    ],
  },
  {
    name: "hide-waits",
    tests: [
      "tests/host/hidden.test.ts",
      "tests/transfers/visibility.test.ts",
      "tests/host/edge-table.test.ts",
    ],
    says: "a hidden page's listener waits for the capture interval instead of issuing at once",
    rule: "WriteAhead T5",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "        Marked: ({ waiting }) => issue(waiting, [], false),\n        Out: (out) =>\n          Option.match(out.waiting, {\n            onNone: () => stay(phase),\n            onSome: (waiting) => issueBehind(out, waiting),\n          }),\n        Backoff: (b) => (b.hiddenRetried",
        replace:
          "        Marked: () => stay(phase),\n        Out: (out) =>\n          Option.match(out.waiting, {\n            onNone: () => stay(phase),\n            onSome: (waiting) => issueBehind(out, waiting),\n          }),\n        Backoff: (b) => (b.hiddenRetried",
      },
    ],
  },
  {
    name: "idb-landed-on-complete",
    tests: ["src/host/platform/indexeddb.test.ts"],
    says: "the IndexedDB adapter answers a batch landed when its transaction completes, though a request failed",
    rule: "WriteAhead R12",
    edits: [
      {
        file: "src/host/platform/indexeddb.ts",
        find: '        Option.match(failed, {\n          onSome: Effect.fail,\n          onNone: () =>\n            succeeded === made\n              ? answer.value()\n              : Effect.fail(new StorageFailure({ reason: "aborted" })),\n        }),',
        replace: "        answer.value(),",
      },
    ],
  },
  {
    name: "idb-load-without-commit",
    tests: ["src/host/platform/indexeddb.test.ts"],
    says: "the IndexedDB adapter's load leaves its transaction to autocommit",
    rule: "WriteAhead R12",
    edits: [
      {
        file: "src/host/platform/indexeddb.ts",
        find: "      read.values = Option.some(track(records.getAll(rangeOf(place))));\n      commit();",
        replace: "      read.values = Option.some(track(records.getAll(rangeOf(place))));",
      },
    ],
  },
  {
    name: "fake-store-drops-last-write",
    tests: ["tests/restore/store-contract.test.ts"],
    says: "the fake Store Layer drops the last write of every batch",
    rule: "WriteAhead R12",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: "      for (const w of writes)",
        replace: "      for (const w of writes.slice(0, -1))",
      },
    ],
  },
  {
    name: "hidden-refused-retried-at-once",
    tests: ["tests/host/hidden.test.ts", "tests/host/edge-table.test.ts"],
    says: "on a hidden page a refused batch's keys are captured again at once, in a loop",
    rule: "WriteAhead R10",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "  if (page.hidden && !out.hiddenRetried) return issue(waiting, [], true);",
        replace: "  if (page.hidden) return issue(waiting, [], true);",
      },
    ],
  },
  {
    name: "hidden-held-marks-wait",
    tests: ["tests/host/edge-table.test.ts", "tests/host/hidden.test.ts"],
    says: "a hidden page's marks wait for the capture interval once a held batch answers",
    rule: "WriteAhead I12",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "      if (waiting.tickets.length > 0 || at <= page.now || page.hidden)",
        replace: "      if (waiting.tickets.length > 0 || at <= page.now)",
      },
    ],
  },
  {
    name: "refused-batch-forgotten",
    tests: ["tests/write-lanes/write-ahead-records.test.ts", "tests/write-lanes/ledger.test.ts"],
    says: "a refused batch's keys are not captured again, so its records wait for their next change",
    rule: "WriteAhead I21",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "  const waiting = waitingIn(out, { again: head?.marks ?? [] });",
        replace: "  const waiting = waitingIn(out, {});",
      },
    ],
  },
  {
    name: "ticket-answered-by-empty-batch",
    tests: ["tests/stories/storage.test.ts", "tests/write-lanes/write-ahead-records.test.ts"],
    says: "a capture carrying a ticket is answered landed without its batch being written",
    rule: "WriteAhead I15",
    edits: [
      {
        file: "src/host/edge.ts",
        find: "      if (writes.length === 0 && head) return step(Occasion.HeadLanded());",
        replace:
          "      if ((carried.length > 0 || writes.length === 0) && head) return step(Occasion.HeadLanded());",
      },
    ],
  },
  {
    name: "withheld-ticket-sent-at-capture",
    tests: ["tests/restore/unencodable.test.ts", "src/core/persist.test.ts"],
    says: "a ticket whose identity is withheld at its capture is answered with the batch, so its send goes with no actor record on disk",
    rule: "WriteAhead R13",
    edits: [
      {
        file: "src/core/persist.ts",
        find: "      Option.exists(identityOf(t), (actor) => withheld.has(actorKey(actor))),",
        replace:
          "      Option.exists(identityOf(t), (actor) => withheld.size < 0 && withheld.has(actorKey(actor))),",
      },
    ],
  },
  {
    name: "capture-serves-mail",
    tests: ["src/core/persist.test.ts"],
    says: "a capture runs the step's drain, so issuing a batch serves mail and starts work",
    rule: "WriteAhead I8",
    edits: [
      {
        file: "src/core/step.ts",
        find: "    persistence.capture(input.tickets, input.again);\n\n    return tx.out();\n",
        replace: "    persistence.capture(input.tickets, input.again);\n",
      },
    ],
  },
  {
    name: "promoted-sent-without-store",
    tests: ["tests/host/storage-words.test.ts"],
    says: "a commit queued before the store closed is promoted and sent with no batch acknowledging it",
    rule: "WriteAhead I15",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "    if (!resend && !persisted(at.actor) && tx.declaresPersist(at.actor)) {",
        replace: "    if (false) {",
      },
    ],
  },
  {
    name: "start-roots-instance-lanes",
    tests: ["tests/draft/sections.test.ts"],
    says: "a start owns an instance's lanes at the root, so they are saved with no subject and the next boot carries them unread",
    rule: "WriteAhead I17",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: '    owner: OwnedBy.$is("Scope")(lane.head.owner) ? lane.head.owner : OwnedBy.Root(),',
        replace: "    owner: OwnedBy.Root(),",
      },
    ],
  },
  {
    name: "behind-unbounded",
    tests: ["tests/host/edge-table.test.ts", "tests/host/tab-stories.test.ts"],
    says: "every due issue goes behind the flying batches, however many are out, so a hung head grows memory without bound",
    rule: "Host R16",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "out.flying.length < 2;",
        replace: "out.flying.length >= 0;",
      },
    ],
  },
  {
    name: "replacement-drops-marks",
    tests: ["tests/host/edge-table.test.ts"],
    says: "when the head lands, what waits issues alone, without the marks of the batch still out ahead of it",
    rule: "Host I28",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "          onSome: (waiting) => issueBehind(left, waiting),",
        replace: "          onSome: (waiting) => issue(waiting, [], false),",
      },
    ],
  },
];
