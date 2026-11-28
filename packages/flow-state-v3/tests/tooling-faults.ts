import type { Fault } from "./faults.ts";

/**
 * Wrong test tooling the tests must reject: each breaks one rule of the Stories Spec in
 * `src/host/testing/` or the bench, or of the command line in `src/host/cli/`, planted alone like
 * the runtime's faults.
 */
export const toolingFaults: ReadonlyArray<Fault> = [
  {
    name: "skip-drops-breaches",
    tests: ["tests/rules/reloads.test.ts"],
    says: "a reload variant stopped by a skippable fault is judged on nothing, so what the reload broke before it hides",
    rule: "Stories R13 (reload sweep)",
    edits: [
      {
        file: "tests/rules/sweep.ts",
        find: "[...brokenOf(recorded), ...instanceBreachesOf(recorded)]",
        replace: "[...brokenOf(recorded).slice(0, 0), ...instanceBreachesOf(recorded).slice(0, 0)]",
      },
    ],
  },
  {
    name: "skip-outside-window",
    tests: ["tests/rules/reloads.test.ts"],
    says: "the reload sweep lets a variant skip at any position, a hold's window or not",
    rule: "Stories R13 (reload sweep)",
    edits: [
      { file: "tests/rules/sweep.ts", find: "        (held(at) ||", replace: "        (true ||" },
    ],
  },
  {
    name: "dispose-exit-dropped",
    tests: ["tests/stories/disposals.test.ts"],
    says: "a Story drops its Runtime disposal's Exit, so a cleanup that failed past the bound is never seen",
    rule: "Stories R5",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "Effect.sync(() => void (disposals[slot] = Option.some(exit))),",
        replace: "Effect.sync(() => void exit),",
      },
    ],
  },
  {
    name: "fixture-key-ignored",
    tests: ["tests/draft/sections.test.ts"],
    says: "the images fake ignores its idempotency key, so a put repeated for one image stores it twice",
    rule: "Testing O3 (idempotency keys)",
    edits: [
      {
        file: "fixtures/draft/server/images.ts",
        find: '      idempotencyKey: "image",\n',
        replace: "",
      },
    ],
  },
  {
    name: "fake-cleanup-ignored",
    tests: ["tests/sign-in/cleanups.test.ts"],
    says: "a held fake call's armed cleanup is swallowed when the call is interrupted, so no Story sees a cleanup fail",
    rule: "Actors R23",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: "Effect.sync(() => void gone.add(entry.answer)).pipe(Effect.andThen(cleanup)),",
        replace:
          "Effect.sync(() => void gone.add(entry.answer)).pipe(Effect.andThen(cleanup), Effect.catchCause(() => Effect.void)),",
      },
    ],
  },
  {
    name: "abort-fails-the-waiter",
    tests: ["tests/stories/storage.test.ts"],
    says: "a reload's abort of the dying tab's held write fails its waiter, so the dead tab runs again",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: '        else answeredAs(out, { ...out.batch, status: "aborted", answered: Option.none() });',
        replace:
          '        else\n          tell(\n            answeredAs(out, { ...out.batch, status: "aborted", answered: Option.none() }),\n            Exit.fail(new StorageFailure({ reason: "aborted" })),\n          );',
      },
    ],
  },
  {
    name: "abort-keeps-held",
    tests: ["tests/stories/storage.test.ts"],
    says: "a reload leaves the dying tab's held writes held, so a later release takes one meant for the live tab",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: '        else answeredAs(out, { ...out.batch, status: "aborted", answered: Option.none() });',
        replace: "        else void out;",
      },
    ],
  },
  {
    name: "dead-tab-answered",
    tests: ["tests/stories/reload.test.ts"],
    says: "the test tooling's release of a dead tab's held call completes its waiter, so the dead tab runs again",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: "    if (Option.isSome(exit) && alive(entry.tab) && !gone.has(entry.answer)) {",
        replace: "    if (Option.isSome(exit) && !gone.has(entry.answer)) {",
      },
    ],
  },
  {
    name: "deadline-passed-answered",
    tests: ["tests/stories/wire.test.ts"],
    says: "a held call released after its commit's deadline reads as answered, though no waiter heard it",
    rule: "Stories R9",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: "    if (Option.isSome(exit) && alive(entry.tab) && !gone.has(entry.answer)) {",
        replace: "    if (Option.isSome(exit) && alive(entry.tab)) {",
      },
    ],
  },
  {
    name: "step-left-unsettled",
    tests: ["tests/stories/storage.test.ts"],
    says: "the test tooling ends a step without running its tab's queued tasks",
    rule: "Stories R5",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "      clock.settle();\n\n      return !built.driver.pending();",
        replace: "      return true;",
      },
    ],
  },
  {
    name: "drop-at-request-handled",
    tests: ["tests/stories/wire.test.ts"],
    says: "a call dropped at request still reaches the server and changes its truth",
    rule: "Stories I8",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: '      if (at === "response") handled(call.server, call.endpoint, call.input);',
        replace: "      handled(call.server, call.endpoint, call.input);",
      },
    ],
  },
  {
    name: "control-ignored",
    tests: ["tests/stories/fake.test.ts"],
    says: "a fake control leaves the server's truth as it was",
    rule: "Stories R8",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: "            onSuccess: (truth) => void truths.set(server, truth),",
        replace: "            onSuccess: () => undefined,",
      },
    ],
  },
  {
    name: "cut-shares-the-store",
    tests: ["tests/stories/steps.test.ts"],
    says: "a checkpoint holds the live store, so later steps change an earlier cut",
    rule: "Stories I15",
    edits: [
      {
        file: "src/host/platform/memory.ts",
        find: "    records: () => new Map(records),",
        replace: "    records: () => records,",
      },
    ],
  },
  {
    name: "reload-forgets-uses",
    tests: ["tests/cells/cells.test.ts"],
    says: "a reload boots the tab's next open without ensuring the actors the Story still uses",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "    for (const { actor, context, count } of next.uses.values())\n      for (let k = 0; k < count; k++) attach(next.opened, actor, context);",
        replace: "    next.uses.clear();",
      },
    ],
  },
  {
    name: "setup-services-built",
    tests: ["tests/stories/storage.test.ts"],
    says: "a Story's tab builds the setup's own services in place of its fixtures",
    rule: "Stories R7",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "{ ...subject.config, services }",
        replace: "{ services, ...subject.config }",
      },
    ],
  },
  {
    name: "raw-step-unowned",
    tests: ["tests/stories/foreign.test.ts"],
    says: "a run takes steps of another app's Story and runs them against a machine its app lacks",
    rule: "Actors R24",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "    Object.values(subject.config.app.machines).some((e) => entryIdOf(e) === actor.machine)",
        replace: '    Object.values(subject.config.app.machines).some((e) => entryIdOf(e) !== "")',
      },
    ],
  },
  {
    name: "trace-own-path",
    tests: ["tests/cli/cli.test.ts"],
    says: "flow trace prints its own copy of the trace, short of the run's last event",
    rule: "CommandLine O2",
    edits: [
      {
        file: "src/host/cli/main.ts",
        find: 'const rendered = render(ran.trace, "text", buildTextOptions(viewOptions, validLimit));',
        replace:
          'const rendered = render({ ...ran.trace, events: ran.trace.events.slice(0, -1) }, "text", buildTextOptions(viewOptions, validLimit));',
      },
    ],
  },
  {
    name: "checkpoint-without-state",
    tests: ["tests/cli/cli.test.ts"],
    says: "flow story run prints each checkpoint but not its actors' states",
    rule: "CommandLine O2",
    edits: [
      {
        file: "src/host/cli/main.ts",
        find: "    const actors = Object.entries(cp.actors)",
        replace: "    const actors = Object.entries(cp.actors).slice(0, 0)",
      },
    ],
  },
  {
    name: "list-first-app-only",
    tests: ["tests/cli/cli.test.ts"],
    says: "flow story list names the Stories of the config's first app alone",
    rule: "CommandLine O1",
    edits: [
      {
        file: "src/host/cli/discover.ts",
        find: "    ...config.apps.map(({ app, stories }) => ({ app: Option.some(app.id), stories })),",
        replace:
          "    ...config.apps.slice(0, 1).map(({ app, stories }) => ({ app: Option.some(app.id), stories })),",
      },
    ],
  },
  {
    name: "failure-succeeds",
    tests: ["tests/cli/cli.test.ts"],
    says: "a config that does not load, an unknown Story or a rejected run exits 0",
    rule: "CommandLine O3",
    edits: [
      {
        file: "src/host/cli/main.ts",
        find: 'const refused = (error: FlowError) => Effect.as(Console.error(renderAll(error, "text")), 2);',
        replace:
          'const refused = (error: FlowError) => Effect.as(Console.error(renderAll(error, "text")), 0);',
      },
    ],
  },
  {
    name: "dispose-forgets-uses",
    tests: ["tests/stories/steps.test.ts"],
    says: "the test tooling's disposeRuntime forgets the Story's uses, so the next reload ensures nothing",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "      disposeRuntime: ({ forget }) => {\n",
        replace: "      disposeRuntime: ({ forget }) => {\n        uses.clear();\n",
      },
    ],
  },
  {
    name: "trace-omits-requests",
    tests: ["tests/transfers/trace.test.ts"],
    says: "the trace leaves out the calls the fake servers received",
    rule: "Stories I20",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: '    (index) => note({ kind: "call", step: stepAt, now: clockNow, index }),\n',
        replace: "    () => undefined,\n",
      },
    ],
  },
  {
    name: "testing-entry-imports-runner",
    tests: ["tests/bench/load.test.ts"],
    says: "the testing entry imports the test runner at load, so the bench's fixtures pull it in",
    rule: "Testing O1",
    edits: [
      {
        file: "src/host/testing/store-contract.ts",
        find: 'import { Store, type StorageFailure, StoreScope, type StoreWrite } from "../store.ts";',
        replace:
          'import "vite-plus/test";\nimport { Store, type StorageFailure, StoreScope, type StoreWrite } from "../store.ts";',
      },
    ],
  },
  {
    name: "store-contract-passes-any-records",
    tests: ["tests/restore/store-contract.test.ts"],
    says: "the store contract accepts any records a store loads, so a store that mangles a text passes",
    rule: "Pending D9",
    edits: [
      {
        file: "src/host/testing/store-contract.ts",
        find: "    sameRecords(loaded, expected)\n",
        replace: "    sameRecords(loaded, loaded)\n",
      },
    ],
  },
  {
    name: "bench-drops-a-round",
    tests: ["tests/bench/run.test.ts"],
    says: "the bench times a Story with its last round of steps cut, so it does less work than the tested run",
    rule: "Stories I18",
    edits: [
      {
        file: "bench/time.ts",
        find: "const run = await story.run();",
        replace: "const run = await story.run({ steps: story.steps.slice(0, -10) });",
      },
    ],
  },
  {
    name: "offline-reaches-server",
    tests: ["tests/stories/wire.test.ts"],
    says: "the test tooling ignores the network going offline, so calls still reach their servers",
    rule: "Stories R17",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: '          offline = kind === "offline";',
        replace: "          void kind;",
      },
    ],
  },
  {
    name: "landed-write-lost",
    tests: ["tests/stories/storage.test.ts"],
    says: "a reload asked to land the held writes marks them landed but writes nothing to the store",
    rule: "Stories R13",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: '        if (inflight === "land") land(out, Option.none());',
        replace:
          '        if (inflight === "land") answeredAs(out, { ...out.batch, status: "landed", answered: Option.none() });',
      },
    ],
  },
  {
    name: "turn-bound-after-the-chain",
    tests: ["tests/stories/story.test.ts"],
    says: "the run judges the turn bound only between tasks, so a chain of commits that answer at once runs past 10,000 turns",
    rule: "Stories I7",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: '.length > TURN_LIMIT)\n        limits.fail("Turns");',
        replace: '.length > Number.POSITIVE_INFINITY)\n        limits.fail("Turns");',
      },
    ],
  },
  {
    name: "refuse-held-lands",
    tests: ["tests/write-lanes/write-ahead-records.test.ts"],
    says: "Fake.storage.refuseHeld() lands the held write instead of refusing it",
    rule: "Stories R11",
    edits: [
      {
        file: "src/host/testing/fake-store.ts",
        find: '      if (word === "refuseHeld")\n        tell(',
        replace: '      if (word === "refuseHeld" && false)\n        tell(',
      },
    ],
  },
  {
    name: "fork-store-empty",
    tests: ["tests/stories/fork.test.ts"],
    says: "a forked reload starts the store empty instead of from the saved records, batches and words",
    rule: "Stories R18",
    edits: [
      { file: "src/host/testing/run.ts", find: "    saved.store,\n", replace: "    noStore,\n" },
    ],
  },
  {
    name: "fork-servers-fresh",
    tests: ["tests/stories/fork.test.ts"],
    says: "a forked reload starts every fake server fresh instead of from the saved truth, calls and words",
    rule: "Stories R18",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "    saved.servers,\n",
        replace: "    noServers,\n",
      },
    ],
  },
  {
    name: "fork-actors-dropped",
    tests: ["tests/stories/fork.test.ts"],
    says: "a forked reload forgets the actors the Story holds, so it ensures none of them again",
    rule: "Stories R18",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "          uses: new Map(saved.uses),",
        replace: "          uses: new Map<string, Use>(),",
      },
    ],
  },
  {
    name: "fork-clock-zero",
    tests: ["tests/stories/fork.test.ts"],
    says: "a forked reload boots its open at time 0 instead of the saved time",
    rule: "Stories R18",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "  let now = saved.now;",
        replace: "  let now = 0;",
      },
    ],
  },
  {
    name: "read-encodes-memory",
    tests: ["tests/transfers/standing-order.test.ts"],
    says: "a typed read shows memory in its encoded form, so a Date field reads as its string",
    rule: "Stories R12",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "      return Option.getOrUndefined(snapshotIn(world, machines, actor));",
        replace:
          "      return Option.getOrUndefined(Option.map(snapshotIn(world, machines, actor), (s) => ({ ...s, memory: JSON.parse(JSON.stringify(s.memory)) })));",
      },
    ],
  },
  {
    name: "token-ignores-definition",
    tests: ["tests/stories/read.test.ts"],
    says: "an evidence selector matches an event by name alone, so another machine's same-named event matches",
    rule: "Stories R12",
    edits: [
      {
        file: "src/host/testing/select.ts",
        find: "          e.actor.machine === machine &&",
        replace: "          machine !== undefined &&",
      },
    ],
  },
  {
    name: "lost-as-fakelost",
    tests: ["tests/stories/wire.test.ts", "tests/write-lanes/payment-held.test.ts"],
    says: "a dropped call fails with FakeLost instead of its server's lost error, so the port sees an undeclared error",
    rule: "Stories R9",
    edits: [
      {
        file: "src/host/testing/fake.ts",
        find: '      mark(call.index, at === "response" ? "dropped at response" : "dropped at request");\n\n      return Effect.fail(call.server.lost());',
        replace:
          '      mark(call.index, at === "response" ? "dropped at response" : "dropped at request");\n\n      return Effect.fail(new FakeLost());',
      },
    ],
  },
  {
    name: "stress-draws-no-refusal",
    tests: ["tests/generated/profiles.stress.test.ts"],
    says: "the stress generator draws refusals but never arms them, so the store refuses no batch",
    rule: "Testing O6",
    edits: [
      {
        file: "src/host/testing/generate.ts",
        find: '    if (write === "refuse") front.push(storage("refuse"));',
        replace: '    if (write === "refuse" && false) front.push(storage("refuse"));',
      },
    ],
  },
];
