import type { Fault } from "./faults.ts";

const PALETTE = "tests/command-palette/told.test.ts";
const MENU = "tests/command-palette/menu.test.ts";
const PAGER = "tests/search/pager.test.ts";
const SIGN_IN = "tests/sign-in/told.test.ts";
const KANBAN = "tests/kanban/told.test.ts";
const COURIER = "tests/shop/courier.test.ts";
const STEP = "tests/stories/emits-step.test.ts";
const REPORT = "src/host/emit-report.test.ts";
const PORTS = "tests/turn/guard-ports.test.ts";
const WIZARD = "tests/wizard/priced.test.ts";
const PROPS = "src/host/props.test.ts";
const BACKLOG = "src/host/backlog.test.ts";

const many = (
  name: string,
  tests: ReadonlyArray<string>,
  says: string,
  rule: string,
  edits: Fault["edits"],
) => ({ name, tests, says, rule, edits }) satisfies Fault;

const one = (
  name: string,
  tests: ReadonlyArray<string>,
  says: string,
  rule: string,
  file: string,
  find: string,
  replace: string,
) => ({ name, tests, says, rule, edits: [{ file, find, replace }] }) satisfies Fault;

/**
 * The planted faults of emits, props and guard ports: when emits are told and delivered, how a
 * props patch is merged and reacted to, and how a host answers its fragment's guards.
 */
export const emitFaults: ReadonlyArray<Fault> = [
  one(
    "emit-per-step",
    [SIGN_IN],
    "emits are delivered at every step's end, before the slice that owes mail publishes",
    "Host R3, I4",
    "src/host/driver.ts",
    "      return;\n    }\n\n    if (isDisposed(world.life)) {",
    "    }\n\n    if (isDisposed(world.life)) {",
  ),
  one(
    "deliver-owed-at-stop",
    [SIGN_IN],
    "emits owed when the Runtime leaves Open are still delivered",
    "Host Emits",
    "src/host/driver.ts",
    "      pending.emitted.length = 0;\n      pending.finished.length = 0;\n",
    "      publication.publish(world, pending, true);\n",
  ),
  one(
    "emits-out-of-turn-order",
    [REPORT],
    "a publication's emits are delivered last turn first",
    "Host R3",
    "src/host/emits.ts",
    "    for (const e of emitted)",
    "    for (const e of emitted.toReversed())",
  ),
  one(
    "report-dropped",
    [REPORT],
    "a listener's throw is swallowed with no report",
    "Host R3, throw",
    "src/host/emits.ts",
    "      if (Result.isFailure(ran))",
    "      if (Result.isFailure(ran) && ran !== ran)",
  ),
  one(
    "emit-payload-unchecked",
    [PALETTE],
    "an emit's payload is told without its codec's check",
    "Changes R19, W8",
    "src/core/walk-payload.ts",
    "              Option.fromUndefinedOr(from.view.compiled.emits.get(emit.name)),",
    "              Option.none(),",
  ),
  one(
    "fragment-emit-at-root",
    [KANBAN],
    "an instance's emit is told under its host's address",
    "Changes Emits",
    "src/core/walk-payload.ts",
    "            (payload) => ({ address: from.view.key, name: emit.name, payload }) satisfies Emit,",
    "            (payload) => ({ address: from.view.host, name: emit.name, payload }) satisfies Emit,",
  ),
  one(
    "keys-innermost-only",
    [KANBAN],
    "a fragment emit's listener hears only the innermost key in `keys`",
    "Host CallbackInputs",
    "src/host/emits.ts",
    "        heard: { key: keys.at(-1), keys },",
    "        heard: { key: keys.at(-1), keys: keys.slice(-1) },",
  ),
  one(
    "emits-step-unordered",
    [STEP],
    "the Story's emits step passes the right emits in any order",
    "Testing O1",
    "src/host/testing/run.ts",
    "          heard.some((h, i) => !same(h, Option.fromUndefinedOr(emits.at(i))))",
    "          heard.some((h) => !emits.some((w) => same(h, Option.some(w))))",
  ),
  one(
    "props-equal-publishes",
    [MENU],
    "a props patch that changes no prop publishes anyway",
    "Changes R20, C6",
    "src/core/context.ts",
    "    if (Object.keys(next).every((name) => sameValue(next[name], incarnation.props[name])))",
    "    if (Object.keys(next).length < 0)",
  ),
  one(
    "props-undefined-kept",
    [MENU],
    "a prop given as undefined stays undefined instead of returning to its default",
    "Changes Props",
    "src/core/context.ts",
    "          value === undefined ? compiled.props.defaults[name] : value,",
    "          value,",
  ),
  one(
    "props-reactions-each-to-front",
    [MENU],
    "one patch's reactions are served last declared first",
    "Changes Props",
    "src/core/context.ts",
    "      events: reacted.flatMap((r) => Option.toArray(r.event)),",
    "      events: reacted.flatMap((r) => Option.toArray(r.event)).toReversed(),",
  ),
  one(
    "props-default-ignored",
    [PAGER],
    "a local actor starts without its props' defaults",
    "Machines O1, O8",
    "src/core/actor-writes.ts",
    "        ...compiled.props.defaults,",
    "",
  ),
  one(
    "invalid-props-enqueued",
    [PAGER],
    "a prop its Schema refuses is accepted at setProps and at create",
    "Changes Props, E7",
    "src/host/actor-handle.ts",
    "  if (first !== undefined) raise(flowError([first, ...rest]));",
    "  if (first !== undefined && rest.length < 0) raise(flowError([first, ...rest]));",
  ),
  one(
    "props-on-ref-admitted",
    [PAGER],
    "a ref on a machine that declares props is admitted",
    "Runtime O3",
    "src/host/refs.ts",
    "    if (compiledOf(machine).props.checks.size > 0)",
    "    if (compiledOf(machine).props.checks.size < 0)",
  ),
  one(
    "guard-fill-ignored",
    [COURIER, PORTS],
    "a guard port passes whatever its host's filling answers",
    "Machines O1, O4",
    "src/core/turn.ts",
    "          answered,",
    "          () => PASSED,",
  ),
  one(
    "optional-guard-denies",
    [PORTS],
    "a guard port its host left unfilled denies",
    "Machines O1",
    "src/core/walk-payload.ts",
    "          if (filling === undefined || entry === undefined) return Result.succeed(true);",
    '          if (filling === undefined || entry === undefined) return Result.succeed({ _tag: "Flow/Denial", code: "Unfilled" } as const);',
  ),
  one(
    "guard-reads-instance-view",
    [COURIER],
    "a host's guard filling reads its fragment's memory instead of its own",
    "Machines O4",
    "src/core/walk-payload.ts",
    "                memory: host.before,",
    "                memory: view.before,",
  ),
  one(
    "emit-on-refused",
    [PALETTE, SIGN_IN],
    "a turn refused InvalidTurn is accepted with what it did, its emits told",
    "Changes R1, R19",
    "src/core/walk.ts",
    "      return Option.match(Option.fromUndefinedOr(w.refusals[0]), {",
    '      return Option.match(Option.fromUndefinedOr(w.refusals.find((r) => r.code !== "InvalidTurn")), {',
  ),
  one(
    "emit-replayed-on-restore",
    [SIGN_IN, PALETTE],
    "a reload tells again the emits the run told before it",
    "Changes R5, I14",
    "src/host/testing/run.ts",
    "    for (const made of next.remade) createIn(next, made.machine, made.input, made.props);",
    '    for (const made of next.remade) createIn(next, made.machine, made.input, made.props);\n    evidence.push(...evidence.filter((e) => e._tag === "Emitted"));',
  ),
  one(
    "emit-address-at-delivery",
    [SIGN_IN],
    "an instance's emit is told only while its instance is still live at the publication",
    "Changes Emits",
    "src/core/apply.ts",
    "        tx.act(\n          Act.Published({ actor: incarnation.actor, incarnation, why: why.value, shown, emits }),\n        );",
    '        tx.act(\n          Act.Published({\n            actor: incarnation.actor,\n            incarnation,\n            why: why.value,\n            shown,\n            emits: emits.filter((e) => e.address === "" || incarnation.instances.has(e.address)),\n          }),\n        );',
  ),
  one(
    "each-emits-insertion-order",
    [WIZARD],
    "copies are reached in the order they were made, not the list's",
    "Changes R15, W10",
    "src/core/walk.ts",
    "      return instances.toSorted((a, b) => at(a) - at(b));",
    "      return instances.toSorted((a, b) => (at(a) < 0 ? at(b) : at(b) - at(b)));",
  ),
  many(
    "deliver-on-change-only",
    [SIGN_IN],
    "an emit equal to one already delivered is not delivered again",
    "Host R3",
    [
      {
        file: "src/host/emits.ts",
        find: "  const sets = new Map<string, ReadonlyArray<Listener>>();",
        replace:
          "  const sets = new Map<string, ReadonlyArray<Listener>>();\n  const seen = new Set<string>();",
      },
      {
        file: "src/host/emits.ts",
        find: "    const found = handlerAt(listener.handlers, e.address, e.name);",
        replace:
          "    const told = `${e.address}/${e.name}/${JSON.stringify(e.payload)}`;\n    if (seen.has(told)) return;\n    seen.add(told);\n    const found = handlerAt(listener.handlers, e.address, e.name);",
      },
    ],
  ),
  one(
    "listener-detached-on-throw",
    [REPORT],
    "a listener that throws is dropped with every listener of its actor",
    "Host R3, throw",
    "src/host/emits.ts",
    "      if (Result.isFailure(ran))",
    "      if (Result.isFailure(ran) && sets.delete(actorKey(e.actor)))",
  ),
  many(
    "report-per-slice",
    [REPORT],
    "one emit's listener throws are reported once, not once each",
    "Host R3, throw",
    [
      {
        file: "src/host/emits.ts",
        find: "  const sets = new Map<string, ReadonlyArray<Listener>>();",
        replace:
          "  const sets = new Map<string, ReadonlyArray<Listener>>();\n  const reported = new Set<string>();",
      },
      {
        file: "src/host/emits.ts",
        find: "      if (Result.isFailure(ran))",
        replace:
          "      if (Result.isFailure(ran) && !reported.has(e.name) && Boolean(reported.add(e.name)))",
      },
    ],
  ),
  many(
    "emits-step-contains",
    [STEP],
    "the Story's emits step passes when the heard emits contain the listed ones",
    "Testing O1",
    [
      {
        file: "src/host/testing/run.ts",
        find: "          heard.length !== emits.length ||",
        replace: "          heard.length < 0 ||",
      },
      {
        file: "src/host/testing/run.ts",
        find: "          heard.some((h, i) => !same(h, Option.fromUndefinedOr(emits.at(i))))",
        replace: "          emits.some((w) => !heard.some((h) => same(h, Option.some(w))))",
      },
    ],
  ),
  one(
    "props-reaction-throw-refuses-patch",
    [MENU],
    "a props reaction whose `when` throws refuses the whole patch",
    "Changes Props",
    "src/core/context.ts",
    "      props: Option.some(next),",
    '      props: reacted.some((r) => r.outcomes.some((o) => o._tag === "Raise")) ? Option.none() : Option.some(next),',
  ),
  one(
    "props-patch-unadmitted",
    [PROPS],
    "a props patch is taken as the caller holds it, never admitted",
    "Changes Props",
    "src/core/incarnations.ts",
    "      tx.enqueue(Mail.Props({ actor, patch: tx.env.admit(patch) }));",
    "      tx.enqueue(Mail.Props({ actor, patch }));",
  ),
  one(
    "emit-to-disposed-dropped",
    [BACKLOG],
    "a local actor's listeners are released before the publication that shows its last turn",
    "Changes R1, Host R3",
    "src/host/emits.ts",
    "    const now = new Map(sets);",
    "    for (const actor of finished) sets.delete(actorKey(actor));\n    const now = new Map(sets);",
  ),
  one(
    "props-coalesced",
    [BACKLOG],
    "a props patch is dropped while another of its actor's waits",
    "Changes R20",
    "src/core/incarnations.ts",
    "    if (incarnationOf(actor) !== undefined)\n      tx.enqueue(Mail.Props(",
    '    if (incarnationOf(actor) !== undefined && !(tx.world().mail.get(actorKey(actor)) ?? []).some(Mail.$is("Props")))\n      tx.enqueue(Mail.Props(',
  ),
  one(
    "props-merged-at-enqueue",
    [BACKLOG],
    "a props patch is merged with the props when it is sent, not when it is served",
    "Changes R20",
    "src/core/incarnations.ts",
    "      tx.enqueue(Mail.Props({ actor, patch: tx.env.admit(patch) }));",
    "      tx.enqueue(Mail.Props({ actor, patch: tx.env.admit({ ...incarnationOf(actor)?.props, ...patch }) }));",
  ),
  one(
    "props-reaction-behind-mail",
    [BACKLOG],
    "a props reaction waits behind the actor's other mail",
    "Changes R20, R21",
    "src/core/apply-mail.ts",
    "          tx.front(",
    "          ((mails: ReadonlyArray<Mail>) => { for (const m of mails) tx.enqueue(m); })(",
  ),
  many(
    "props-mail-survives-dispose",
    [BACKLOG],
    "a patch waiting when its actor ends outlives the mailbox and changes the last snapshot",
    "Changes Mail",
    [
      {
        file: "src/core/apply-mail.ts",
        find: "          if (ENDS[how._tag].dropsMail)",
        replace: '          if (ENDS[how._tag].dropsMail && how._tag === "Forgotten")',
      },
      {
        file: "src/core/serve.ts",
        find: "        if (incarnation === undefined) return;",
        replace:
          '        if (incarnation === undefined) {\n          const gone = tx.world().ended.get(actorKey(actor));\n          if (gone !== undefined) tx.put("ended", actorKey(actor), { ...gone, props: { ...gone.props, ...patch } });\n          return;\n        }',
      },
    ],
  ),
];
