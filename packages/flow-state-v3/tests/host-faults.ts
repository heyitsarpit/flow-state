import type { Fault } from "./faults.ts";

/**
 * Wrong runtimes of the host's publication and persistence edge: a publication with mail owed, a
 * memo compared after its write or kept for an identity the world no longer shows, a handle that
 * reads the world, a second final, a told listener of an equal snapshot, a second cast, a capture
 * with mail owed, and the edge table's wrong cells; each planted alone.
 */
export const hostFaults: ReadonlyArray<Fault> = [
  {
    name: "report-assumes-reportError",
    rule: "Host I5",
    tests: ["src/host/platform/browser.test.ts"],
    says: "the page's report calls reportError wherever it runs, so on a server a report throws instead of reaching the console",
    edits: [
      {
        file: "src/host/platform/browser.ts",
        find: '  Predicate.hasProperty(globalThis, "reportError") && Predicate.isFunction(globalThis.reportError)',
        replace: "  true",
      },
    ],
  },
  {
    name: "publish-ignores-owed-mail",
    rule: "Host R1",
    tests: ["tests/host/publication.test.ts"],
    says: "a slice whose mail is owed publishes anyway, so listeners hear a partial fan-out",
    edits: [
      {
        file: "src/host/driver.ts",
        find: "    if (world.mail.size > 0) {",
        replace:
          "    if (world.mail.size > 0) {\n      publication.publish(world, pending, false);",
      },
    ],
  },
  {
    name: "memo-written-before-compare",
    rule: "Host I3",
    tests: ["tests/host/publication.test.ts"],
    says: "compare writes the new inside snapshot into the memo first, then reads the memo for the identity check, so a changed actor is not told",
    edits: [
      {
        file: "src/host/publication.ts",
        find: "        const inside = reuse(was, next.value);",
        replace:
          "        const inside = reuse(was, next.value);\n        if (Option.isSome(was)) memo.set(key, { ...was.value, inside: Option.some(inside) });",
      },
      {
        file: "src/host/publication.ts",
        find: "        if (Option.exists(was, (s) => Option.exists(s.inside, (old) => old === inside))) return [];",
        replace:
          "        if (Option.exists(Option.fromUndefinedOr(memo.get(key)), (s) => Option.exists(s.inside, (old) => old === inside))) return [];",
      },
    ],
  },
  {
    name: "getSnapshot-reads-world",
    rule: "Host R2",
    tests: ["tests/host/publication.test.ts"],
    says: "the handle's getSnapshot projects the live world through snapshotIn instead of the last published memo",
    edits: [
      {
        file: "src/host/actor-handle.ts",
        find: "project<D>(driver.publication.view(actor, compiledOf(machine)))",
        replace: "project<D>(snapshotIn(driver.world(), driver.machines, actor))",
      },
      {
        file: "src/host/actor-handle.ts",
        find: 'import { project, type Snapshot } from "./snapshot.ts";',
        replace: 'import { project, snapshotIn, type Snapshot } from "./snapshot.ts";',
      },
    ],
  },
  {
    name: "final-twice",
    rule: "Host I5",
    tests: ["tests/host/publication.test.ts"],
    says: "the last publication tells every shown actor's listeners once more after telling the changed ones, so dispose tells a reader twice",
    edits: [
      {
        file: "src/host/publication.ts",
        find: "      );\n      tellWatchers(Option.none(), watchers.values());\n      end();",
        replace:
          "      );\n      tellWatchers(Option.none(), watchers.values());\n      for (const key of memo.keys()) tell(key);\n      end();",
      },
    ],
  },
  {
    name: "listener-told-unchanged",
    rule: "Host I3",
    tests: ["tests/host/publication.test.ts"],
    says: "compare drops the identity check, so a turn that leaves the snapshot equal still tells the listeners",
    edits: [
      {
        file: "src/host/publication.ts",
        find: "        if (Option.exists(was, (s) => Option.exists(s.inside, (old) => old === inside))) return [];\n",
        replace: "",
      },
    ],
  },
  {
    name: "project-second-cast",
    rule: "Types I4",
    tests: ["tests/surface/derivation.test.ts"],
    says: "project carries a second cast disable, so host/snapshot.ts#project has two named crossings' casts where the derivation test allows one",
    edits: [
      {
        file: "src/host/snapshot.ts",
        find: 'published as Option.Option<Snapshot<D, "outside">>;',
        replace:
          '// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- planted second cast\n  (published as Option.Option<Snapshot>) as Option.Option<Snapshot<D, "outside">>;',
      },
    ],
  },
  {
    name: "capture-while-owed",
    rule: "Host I1",
    tests: ["tests/host/mirror.test.ts"],
    says: "waits never holds a Capture, so a capture reads a world with mail owed and the batch misses avatars",
    edits: [
      {
        file: "src/host/driver.ts",
        find: 'const owed = Input.$is("Capture")(next) && world.mail.size > 0;',
        replace: "const owed = false;",
      },
    ],
  },
  {
    name: "later-cancels-backoff",
    rule: "Host R6",
    tests: ["tests/host/edge-table.test.ts"],
    says: "accept Later in Backoff issues the waiting batch now instead of waiting out the backoff",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: ": stay(EdgePhase.Backoff({ ...b, waiting: { ...b.waiting, marked: true } })),",
        replace: ": issue({ ...b.waiting, marked: true }, [], b.hiddenRetried),",
      },
    ],
  },
  {
    name: "hide-not-behind-flying",
    rule: "Host R6",
    tests: ["tests/host/edge-table.test.ts"],
    says: "accept Later on a hidden page issues the batch without the flying batches in front of it",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "    ? issue(waiting, out.flying, out.hiddenRetried)\n",
        replace: "    ? issue(waiting, [], out.hiddenRetried)\n",
      },
    ],
  },
  {
    name: "marks-not-recarried",
    rule: "Host I9",
    tests: ["tests/host/edge-table.test.ts"],
    says: "issue carries only the waiting marks, not the flying batches' marks",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "flying.flatMap((f) => f.marks),",
        replace: "[],",
      },
    ],
  },
  {
    name: "waiting-without-at",
    rule: "Host I20",
    tests: ["tests/host/edge-table.test.ts"],
    says: "accept Later in Out keeps the due time it had, so a waiting batch can have no ticket and no at",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "at: earlier(out, page.now + page.interval),",
        replace: "at: out.at,",
      },
    ],
  },
  {
    name: "fenced-retried",
    rule: "Host R6",
    tests: ["tests/host/edge-table.test.ts"],
    says: "a head refused fenced is retried with backoff instead of closing the edge",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: 'if (reason === "closed" || reason === "fenced") return closing(ticketsOf(out));',
        replace: 'if (reason === "closed") return closing(ticketsOf(out));',
      },
    ],
  },
  {
    name: "close-keeps-tickets",
    rule: "Host R6",
    tests: ["tests/host/edge-table.test.ts"],
    says: "close in Out closes the edge but answers no ticket, so flying and waiting tickets never hear false",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "Close: () => closing(ticketsOf(phase)),",
        replace: "Close: () => ({ ...closing(ticketsOf(phase)), answered: [] }),",
      },
    ],
  },
  {
    name: "pagehide-skips-backoff",
    rule: "Host R6",
    tests: ["tests/host/edge-table.test.ts"],
    says: "pagehide in Backoff issues nothing, so a death with a refused batch waiting out its backoff loses the save",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "        Backoff: (b) => issue(b.waiting, [], b.hiddenRetried),\n        Closed: () => stay(phase),\n      }),\n    HeadLanded: () =>",
        replace:
          "        Backoff: () => stay(phase),\n        Closed: () => stay(phase),\n      }),\n    HeadLanded: () =>",
      },
    ],
  },
  {
    name: "refused-drops-marks",
    rule: "Host I9",
    tests: ["tests/host/mirror.test.ts", "tests/host/edge-table.test.ts"],
    says: "a refused head's marks are dropped from the waiting set, so the next batch does not carry them",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "const waiting = waitingIn(out, { again: head?.marks ?? [] });",
        replace: "const waiting = waitingIn(out, { again: [] });",
      },
    ],
  },
  {
    name: "hide-skips-owed-mail",
    rule: "Host R1",
    tests: ["src/host/hide-drain.test.ts"],
    says: "a hide captures without serving the owed mail first, so its batch misses what that mail changed",
    edits: [
      {
        file: "src/host/driver.ts",
        find: "      if (now && !running && !held)\n",
        replace: "      if (now && !running && !held && false)\n",
      },
    ],
  },
  {
    name: "stopped-listener-told",
    rule: "Host R4",
    tests: ["tests/host/publication.test.ts"],
    says: "subscribe's stop removes nothing, so a stopped listener is still told",
    edits: [
      {
        file: "src/host/publication.ts",
        find: "        held.told.delete(own);\n\n        if (held.told.size === 0 && listeners.get(key) === held)",
        replace: "        if (held.told.size === 0 && listeners.get(key) === held)",
      },
    ],
  },
];
