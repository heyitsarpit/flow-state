import type { Fault } from "./faults.ts";

const RUN = "src/host/testing/run.ts";
const FAKE = "src/host/testing/fake.ts";
const STORE = "src/host/testing/fake-store.ts";
const ALPHA = "src/host/testing/alphabet.ts";

const DEATH = "tests/host/death.test.ts";
const TABS = "tests/host/tabs.test.ts";
const SERVERS = "tests/host/servers.test.ts";
const ALPHABET = "tests/host/alphabet.test.ts";

/**
 * Wrong runtimes of Host A's store, lock, tabs and fake servers: an unfenced or relaxed store, a
 * forget that loads, a wipe or a held batch that holds nothing, a dropped refusal reason, a Second
 * that loads, a dead holder's lock, an untold lost lock, a no-op mutation, a death that skips or
 * hears pagehide, clocks of dead and frozen tabs, fates out of order, the tab table's wrong rows,
 * and fake-server words that misapply; each planted alone.
 */
export const hostWorldFaults: ReadonlyArray<Fault> = [
  // tests/host/store-epoch.test.ts (via epochCases -> storeContract):
  //   "a later build's load fences the earlier build: its write is refused fenced and lands nothing"
  {
    name: "store-ignores-fence",
    rule: "Host R16",
    tests: ["tests/host/store-epoch.test.ts"],
    says: "the memory store's write skips the fence check, so a batch of a build a later load claimed lands",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: "        write: (batch) => guarded(() => records.apply(batch)),",
        replace: "        write: (batch) => Effect.sync(() => records.apply(batch)),",
      },
    ],
  },

  // tests/host/indexeddb-epoch.test.ts:
  //   "Host R16: a write checks the fence first, inside its own transaction, reading nothing"
  // tests/host/store-epoch.test.ts: "a later build's load fences the earlier build: ..."
  {
    name: "idb-unfenced-write",
    rule: "Host R16",
    tests: ["tests/host/indexeddb-epoch.test.ts"],
    says: "the IndexedDB write transaction no longer adds the claim-mark first, so a fenced batch lands",
    edits: [
      {
        file: "src/host/platform/indexeddb.ts",
        find: "  transact(answers, db, (records, { track, commit }) => {\n    fenced(records, place, claim, track);\n\n    for (const w of batch)",
        replace:
          "  transact(answers, db, (records, { track, commit }) => {\n\n    for (const w of batch)",
      },
    ],
  },

  // tests/host/store-epoch.test.ts: "a later build's load fences the earlier build: ..."
  // tests/host/locks.test.ts: "Host R16: with no locks, the last opener owns: the second tab loads and the first tab's next batch is refused fenced"
  {
    name: "load-claims-nothing",
    rule: "Host R16",
    tests: ["tests/host/store-epoch.test.ts", "tests/host/locks.test.ts"],
    says: "a load takes the scope's claim without moving it on, so an earlier build is not fenced by a later load",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: "      claim += 1;\n      connections.set(name, { claimed: Option.some(claim), open: true });",
        replace: "      connections.set(name, { claimed: Option.some(claim), open: true });",
      },
    ],
  },

  // tests/host/store-epoch.test.ts (storeContract):
  //   "once a build cleared, its own later write is refused fenced, so the forget stays empty"
  {
    name: "clear-keeps-epoch",
    rule: "Restore R10",
    tests: ["tests/host/store-epoch.test.ts"],
    says: "a clear empties the records but leaves the claim, so the clearing build's own later write lands",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: "    clear: () => {\n      records.clear();\n      claim += 1;\n    },",
        replace: "    clear: () => {\n      records.clear();\n    },",
      },
    ],
  },

  // tests/host/forget-clear.test.ts:
  //   "Restore R10: dispose({ forget: true }) calls the store's clear once, last, and loads nothing (the disposal's own save may come first)"
  {
    name: "forget-loads-first",
    rule: "Restore R10",
    tests: ["tests/host/forget-clear.test.ts"],
    says: "the forget's deletion loads the scope before it clears, so the forget reads records it should only delete",
    edits: [
      {
        file: "src/host/close.ts",
        find: "      store.clear.pipe(Effect.mapError((refused) => unforgotten(refused.reason))),",
        replace:
          "      Effect.andThen(store.load, store.clear).pipe(Effect.mapError((refused) => unforgotten(refused.reason))),",
      },
    ],
  },

  // tests/host/store-epoch.test.ts (storeContract, templated per call):
  //   "a build whose scope closed refuses write with closed, as a closed connection does"
  {
    name: "closed-store-writes",
    rule: "Persistence O1",
    tests: ["tests/host/store-epoch.test.ts"],
    says: "a closed build's write is no longer refused, so it still lands in the store",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: '    if (!open) return Option.some<StorageReason>("closed");',
        replace: "    if (!open) return Option.none<StorageReason>();",
      },
    ],
  },

  // tests/host/indexeddb-epoch.test.ts:
  //   "Persistence O1: a write's transaction is readwrite with durability strict"
  {
    name: "idb-relaxed-durability",
    rule: "Persistence O1",
    tests: ["tests/host/indexeddb-epoch.test.ts"],
    says: "the write transaction asks relaxed durability instead of strict, so a batch may be lost before it reaches disk",
    edits: [
      {
        file: "src/host/platform/indexeddb.ts",
        find: 'readonly durability: "strict"',
        replace: 'readonly durability: "strict" | "relaxed"',
      },
      {
        file: "src/host/platform/indexeddb.ts",
        find: '{ durability: "strict" }',
        replace: '{ durability: "relaxed" }',
      },
    ],
  },

  // tests/host/storage-words.test.ts:
  //   "Persistence O1: a wipe closes the open's connection: its next batch is refused closed"
  {
    name: "wipe-keeps-connection",
    rule: "Persistence O1",
    tests: ["tests/host/storage-words.test.ts"],
    says: "a wipe empties the records but leaves the open's connection open, so its next batch lands",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: "        records.clear();\n\n        return records.closeAll();",
        replace: "        records.clear();\n\n        return undefined;",
      },
    ],
  },

  // tests/host/storage-words.test.ts:
  //   "Host R16: with no locks, a second tab's load waits behind the first tab's held batch, and loads it once released"
  {
    name: "held-batch-holds-nothing",
    rule: "Host R16",
    tests: ["tests/host/storage-words.test.ts"],
    says: "a load asked while a batch is held runs at once instead of waiting for the batch to settle",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: "        if (!held()) return read(tab, index);",
        replace: "        if (true) return read(tab, index);",
      },
    ],
  },

  // tests/host/storage-words.test.ts:
  //   `Persistence O1: refuse({ reason: "quota" }) refuses the next batch with quota`
  {
    name: "refuse-reason-dropped",
    rule: "Persistence O1",
    tests: ["tests/host/storage-words.test.ts"],
    says: "a refuse word's reason is dropped and every armed refusal answers failed",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: '            armed?.word === "refuse" ? armed.reason : undefined,',
        replace: '            armed?.word === "refuse" ? ("failed" as const) : undefined,',
      },
    ],
  },

  // tests/host/locks.test.ts:
  //   "Host I12: a tab opened while another holds the lock boots Second and makes no store call"
  {
    name: "second-loads",
    rule: "Host I12",
    tests: ["tests/host/locks.test.ts"],
    says: "a tab that boots Second still loads the store instead of answering without a store call",
    edits: [
      {
        file: "src/host/host.ts",
        find: '        ownership === "Second"\n          ? Effect.succeed(Stored.Second())',
        replace:
          '        ownership === "Second" && false\n          ? Effect.succeed(Stored.Second())',
      },
    ],
  },

  // tests/host/locks.test.ts:
  //   "Host R7: the holder's death frees the lock: a tab opened after it owns the scope and loads"
  // Two edits: the death no longer releases, and a claim no longer checks the holder is alive, so
  // the dead holder's lock blocks the next tab. One edit alone is not caught, because the claim
  // already ignores a dead holder.
  {
    name: "holder-death-keeps-lock",
    rule: "Host R7",
    tests: ["tests/host/locks.test.ts"],
    says: "a dying tab keeps the lock, so a tab opened after it boots Second and never loads",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "    page.onlineListeners.clear();\n    release(open);",
        replace: "    page.onlineListeners.clear();",
      },
      {
        file: "src/host/testing/run.ts",
        find: '          if (Option.exists(locks.holder, alive)) return "Second";',
        replace: '          if (Option.isSome(locks.holder)) return "Second";',
      },
    ],
  },

  // tests/host/locks.test.ts:
  //   "Host R16: once fenced, the old tab writes no more: its later persisted commit ends NotSent NoPersistence with no batch"
  // tests/host/tab-stories.test.ts (zombie-tab) does not read the lost report; by reading, the
  // lock-lost report is the one locks.test.ts row above.
  {
    name: "lost-lock-told",
    rule: "Host R16",
    tests: ["tests/host/locks.test.ts"],
    says: "a store that closes on a fence does not tell the core, so the page's later commit is not answered NoPersistence",
    edits: [
      {
        file: "src/host/edge.ts",
        find: "    if (closed) options.lost();",
        replace: "    if (closed && false) options.lost();",
      },
    ],
  },

  // tests/host/mutate.test.ts:
  //   "Records T2, R5, R6: mutate(${kind}) makes its own change to a saved world, which then boots and keeps every run rule"
  // The brief named src/host/testing/mutations.ts; the change is applied in fake-store.ts's mutate,
  // so the edit goes there.
  {
    name: "mutate-noop",
    rule: "Records T2",
    tests: ["tests/host/mutate.test.ts"],
    says: "Fake.storage.mutate finds a change and applies nothing",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: "      const changed = mutated(kind, records.records());",
        replace: "      const changed = Option.some(new Map<string, Option.Option<string>>());",
      },
    ],
  },

  // "Host R5: closeTab issues the waiting plan inside the Dying window, and under inflight \"land\" the next open restores it"
  {
    name: "death-skips-pagehide",
    rule: "Host R5",
    tests: [DEATH],
    says: "a closeTab's death never issues pagehide, so a plan waiting unsaved is not saved at the death",
    edits: [
      {
        file: RUN,
        find: '    if (page.life !== "Frozen" && death.hide)',
        replace: '    if (page.life === "Gone" && death.hide)',
      },
    ],
  },
  // "Host I9: a plan waiting in Backoff on a hidden page, its one hidden retry spent, is issued at the death and lands under land"
  {
    name: "hidden-death-skips-pagehide",
    rule: "Host I9",
    tests: [DEATH],
    says: "a death of a Hidden page runs no pagehide, so the plan waiting on the hidden page is lost",
    edits: [
      {
        file: RUN,
        find: '    if (page.life !== "Frozen" && death.hide)',
        replace: '    if (page.life === "Shown" && death.hide)',
      },
    ],
  },
  // "Host R7: a frozen page's death hears no pagehide: nothing is issued at it, whatever hide says"
  {
    name: "frozen-death-hears-pagehide",
    rule: "Host R7",
    tests: [DEATH],
    says: "a frozen page's death runs its pagehide listeners, so a batch is issued at a death that hears none",
    edits: [
      {
        file: RUN,
        find: '    if (page.life !== "Frozen" && death.hide)',
        replace: "    if (death.hide)",
      },
    ],
  },
  // "Host R5: a closed tab's clock never moves: its due timer never fires" (tabs.test.ts).
  // Not traced: the tab-stories back-twice-close row under land, which the brief also named.
  {
    name: "death-settles-clock",
    rule: "Host R5",
    tests: [TABS],
    says: "advance moves a closed open's clock too, so its due timer fires after the close",
    edits: [
      {
        file: RUN,
        find: "  const moveClocks = () => {\n    for (const page of livePages())",
        replace: "  const moveClocks = () => {\n    for (const page of [...pages.values()])",
      },
    ],
  },
  // "Host I11: under inflight \"land\" every held batch lands in issue order and none is answered"
  // Not caught by this row as written: it checks each batch's status and answer, never the order
  // in which the batches land. Reversal leaves the statuses unchanged.
  {
    name: "fate-out-of-order",
    rule: "Host I11",
    tests: [DEATH],
    says: "a death's fate lands its held batches in reverse issue order",
    edits: [
      {
        file: STORE,
        find: "      for (const out of batches.filter(",
        replace: "      for (const out of batches.toReversed().filter(",
      },
    ],
  },
  // "Host R5, I11: under inflight \"abort\" the pagehide batch is aborted, never answered, and the plan is not restored"
  {
    name: "abort-lands-pagehide",
    rule: "Host R5, I11",
    tests: [DEATH],
    says: "under inflight abort, held batches land instead of aborting, so the pagehide batch lands",
    edits: [
      {
        file: STORE,
        find: '        else answeredAs(out, { ...out.batch, status: "aborted", answered: Option.none() });',
        replace: "        else land(out, Option.none());",
      },
    ],
  },
  // "Host I11: a late answer whose caller's tab died is never delivered: the dead open's clock never moves" (servers.test.ts).
  // Two edits, because the late timer sits on the dead open's clock: without the clock edit the
  // guard removal alone is unreachable. Overlaps death-settles-clock by design.
  {
    name: "dead-open-answered",
    rule: "Host I11",
    tests: [SERVERS],
    says: "a late answer is delivered to a dead open's caller, since the dead open's clock also keeps moving",
    edits: [
      {
        file: FAKE,
        find: "          if (!alive(call.tab)) return Effect.never;\n",
        replace: "",
      },
      {
        file: RUN,
        find: "  const moveClocks = () => {\n    for (const page of livePages())",
        replace: "  const moveClocks = () => {\n    for (const page of [...pages.values()])",
      },
    ],
  },
  // "Persistence O1: closeTab with lostAcked: 1 undoes the open's last landed batch: the store holds the records from before it"
  {
    name: "lost-acked-ignored",
    rule: "Persistence O1",
    tests: [DEATH],
    says: "a death's lostAcked count undoes nothing, so the acknowledged batches stay in the store",
    edits: [
      {
        file: RUN,
        find: "    if (death.lostAcked !== undefined) store.lostAcked(open, death.lostAcked);",
        replace: "    if (death.lostAcked !== undefined) store.lostAcked(open, 0);",
      },
    ],
  },
  // "Host R7: a frozen tab's clock stands still while frozen, and its due timer fires once at resume"
  {
    name: "frozen-clock-moves",
    rule: "Host R7",
    tests: [TABS],
    says: "advance moves a frozen open's clock, so its due timer fires while the page is frozen",
    edits: [
      {
        file: RUN,
        find: '      if (page.life !== "Frozen") {\n        const behind',
        replace: '      if (page.life !== "Gone") {\n        const behind',
      },
    ],
  },
  // "Host R17: hide on a Hidden tab is the script fault AlreadyHidden"
  {
    name: "hide-twice-allowed",
    rule: "Host R17",
    tests: [TABS],
    says: "hide on a Hidden tab is allowed, so it stays Hidden instead of the AlreadyHidden script fault",
    edits: [
      {
        file: RUN,
        find: '    Hidden: { fault: "AlreadyHidden" },',
        replace: '    Hidden: { to: "Hidden" },',
      },
    ],
  },
  // "Host R17: inTab on a Frozen tab is the script fault TabFrozen"
  {
    name: "intab-on-frozen-runs",
    rule: "Host R17",
    tests: [TABS],
    says: "inTab on a Frozen tab runs its steps instead of the TabFrozen script fault",
    edits: [
      {
        file: RUN,
        find: '  inTab: {\n    Shown: { to: "Shown" },\n    Hidden: { to: "Hidden" },\n    Frozen: { fault: "TabFrozen" },',
        replace:
          '  inTab: {\n    Shown: { to: "Shown" },\n    Hidden: { to: "Hidden" },\n    Frozen: { to: "Frozen" },',
      },
    ],
  },
  // "Testing O3: late(d) answers d after the call, on the calling tab's clock"
  {
    name: "late-answers-at-once",
    rule: "Testing O3",
    tests: [SERVERS],
    says: "late(d) answers after a zero delay instead of d",
    edits: [
      {
        file: FAKE,
        find: "      Effect.andThen(Effect.sleep(after)),",
        replace: "      Effect.andThen(Effect.sleep(0)),",
      },
    ],
  },
  // "Testing O3: duplicate() delivers the next request twice: the server logs two calls for one send"
  // Caveat: the logged count (toHaveLength(2)) still passes under this edit; only the endings
  // expectation can catch it, and I have not traced where its second "success" comes from.
  // "Testing O3: a repeated key runs the handler once and answers the first answer again"
  {
    name: "idempotency-runs-twice",
    rule: "Testing O3",
    tests: [SERVERS],
    says: "a repeated idempotency key runs the handler again instead of answering the first answer",
    edits: [
      {
        file: FAKE,
        find: "      if (Option.isSome(known)) return known;",
        replace: "      if (Option.isNone(key) && Option.isSome(known)) return known;",
      },
    ],
  },
  // "Testing O3: hold({ times: 2 }) holds the next two calls"
  {
    name: "times-applies-once",
    rule: "Testing O3",
    tests: [SERVERS],
    says: "hold({ times }) queues one wait however large times is, so only the first call is held",
    edits: [
      {
        file: FAKE,
        find: "          waits(server, endpoint, { word: kind, at, step: step() }, times);",
        replace: "          waits(server, endpoint, { word: kind, at, step: step() }, 1);",
      },
    ],
  },
  // "Testing O3: refuse() on a port fake fails the call with the server's lost error before the handler runs"
  {
    name: "port-refuse-runs-handler",
    rule: "Testing O3",
    tests: [SERVERS],
    says: "refuse() runs the handler before refusing the call, on a port fake and on Fake.http, which share the word",
    edits: [
      {
        file: FAKE,
        find: '    refuse: (call) => {\n      mark(call.index, "refused at request");',
        replace:
          '    refuse: (call) => {\n      handled(call.server, call.endpoint, call.input);\n      mark(call.index, "refused at request");',
      },
    ],
  },
  // "Testing O3: refuse() fails the request before the server: the handler never runs (Fake.Refused)"
  // Not separable from port-refuse-runs-handler: Fake.http serves through the same WORDS.refuse,
  // so this is the identical edit, caught by the HTTP row instead.
  // "Testing O3: close() on a port fake runs the handler and loses the answer"
  {
    name: "port-close-skips-handler",
    rule: "Testing O3",
    tests: [SERVERS],
    says: "close() loses the answer without running the handler, on a port fake and on Fake.http, which share the word",
    edits: [
      {
        file: FAKE,
        find: "    close: (call) => {\n      handled(call.server, call.endpoint, call.input);\n",
        replace: "    close: (call) => {\n",
      },
    ],
  },
  // "Testing O3: close() cuts the response after the handler ran (Fake.Closed)"
  // Not separable from port-close-skips-handler: Fake.http serves through the same WORDS.close.
  // "Testing O6: stress runs over seeds 1 to 20 draw freeze"
  {
    name: "alphabet-drops-freeze",
    rule: "Testing O6",
    tests: [ALPHABET],
    says: "the host-event alphabet has no freeze word, so no generated run draws one",
    edits: [
      {
        file: ALPHA,
        find: '  event("freeze", "page", false),\n',
        replace: "",
      },
    ],
  },
  {
    name: "locks-rejection-hangs",
    rule: "Persistence O7",
    tests: ["src/host/platform/browser.test.ts"],
    says: "a rejected navigator.locks.request answers nothing, so the claim and the boot never end",
    edits: [
      {
        file: "src/host/platform/browser.ts",
        find: "                .catch(() => {\n                  if (!cancelled)\n                    resume(Effect.succeed({ owned: true, release: () => Effect.void }));\n                });",
        replace: "                .catch(() => undefined);",
      },
    ],
  },
];
