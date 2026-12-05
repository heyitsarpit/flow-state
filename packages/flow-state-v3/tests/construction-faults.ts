import type { Fault } from "./faults.ts";

const CONSTRUCTION = "tests/compile/construction.test.ts";

const STANDING_ORDER = "tests/transfers/standing-order.test.ts";

const TRUSTED_DEVICE = "tests/sign-in/trusted-device.test.ts";

/**
 * Wrong compilers of a definition's and machine's configuration: a raw TypeError before the
 * decode, a decode that trusts what it should refuse, a foreign token taken by name, a callback's
 * throw that escapes raw, and a payload kept whole.
 */
export const constructionFaults: ReadonlyArray<Fault> = [
  {
    name: "definition-null-raw",
    tests: [CONSTRUCTION, STANDING_ORDER],
    says: "definition(null) throws a raw TypeError before its decode",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/definition-declare.ts",
        find: "const declare = (raw: unknown, fragment: boolean) => {\n  const config = admitConfig(raw);",
        replace:
          "const declare = (raw: unknown, fragment: boolean) => {\n  void Object.keys(raw as object);\n  const config = admitConfig(raw);",
      },
    ],
  },
  {
    name: "operations-record-unchecked",
    tests: [CONSTRUCTION, STANDING_ORDER, TRUSTED_DEVICE],
    says: "what the operations callback returns is trusted without its decode",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/config.ts",
        find: "  const opsParsed = operationsIntake(isUnknownObject(called.success) ? flat : called.success);\n\n  if (Result.isFailure(opsParsed) && Option.isSome(opsParsed.failure.thrown))\n    return refuseWithCause(opsParsed.failure.findings, opsParsed.failure.thrown);\n\n  return Result.match(opsParsed, {\n    onFailure: ({ findings }) => ({ operations: none, malformed: findings, nested: noNesting }),\n    onSuccess: ({ value }) => ({ operations: value, malformed: noMalformed, nested }),\n  });",
        replace:
          "  return { operations: called.success as unknown as typeof none, malformed: noMalformed, nested };",
      },
    ],
  },
  {
    name: "operations-throw-raw",
    tests: [CONSTRUCTION],
    says: "an operations callback that throws escapes raw",
    rule: "Diagnostics R1, R6",
    edits: [
      {
        file: "src/config.ts",
        find: '  if (Result.isFailure(called))\n    return raise(\n      flowErrorOf(\n        [{ code: "Defect", path: ["operations"], details: { reason: "OperationsThrew" } }],\n        called.failure,\n      ),\n    );',
        replace: "  if (Result.isFailure(called)) throw called.failure;",
      },
    ],
  },
  {
    name: "body-throw-raw",
    tests: [CONSTRUCTION],
    says: "a machine body that throws escapes raw",
    rule: "Diagnostics R1, R6",
    edits: [
      {
        file: "src/machine.ts",
        find: '    return Construction.Refused({\n      findings: [{ code: "Defect", path: ["body"], details: { reason: "BodyThrew" } }],',
        replace:
          '    if (Number.isFinite(0)) throw written.failure;\n  if (Result.isFailure(written))\n    return Construction.Refused({\n      findings: [{ code: "Defect", path: ["body"], details: { reason: "BodyThrew" } }],',
      },
    ],
  },
  {
    name: "machine-null-raw",
    tests: [CONSTRUCTION],
    says: "machine(null) reads the definition's tokens before checking it",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/machine.ts",
        find: '  const read = madeOf("definition")(definition, ["definition"]);',
        replace: '  const read = Result.succeed({ owner: Symbol("unchecked") });',
      },
    ],
  },
  {
    name: "delay-object-unchecked",
    tests: [CONSTRUCTION, TRUSTED_DEVICE],
    says: "a fixed delay of any object, such as { sec: 5 }, is accepted",
    rule: "Compile R4",
    edits: [
      {
        file: "src/config.ts",
        find: "  DurationObject,\n]).annotate",
        replace: "  Schema.Unknown,\n]).annotate",
      },
    ],
  },
  {
    name: "constant-start-unchecked",
    tests: [CONSTRUCTION, STANDING_ORDER],
    says: "a constant start its field's Schema refuses is accepted",
    rule: "Compile R4, R5",
    edits: [
      {
        file: "src/construction.ts",
        find: "    () => !Schema.is(schema)(lifted.success.value),",
        replace: "    () => false,",
      },
    ],
  },
  {
    name: "computed-start-accepted",
    tests: ["tests/turn/creation.test.ts"],
    says: "a function given to Flow.initial is judged as a constant, so it is refused only when its Schema refuses a function",
    rule: "Compile R5",
    edits: [
      {
        file: "src/construction.ts",
        find: "  if (Predicate.isFunction(value))",
        replace: "  if (Predicate.isFunction(value) && false)",
      },
    ],
  },
  {
    name: "foreign-guard-by-name",
    tests: [CONSTRUCTION],
    says: "a guard of another definition's operation of the same name is accepted",
    rule: "Compile R3",
    edits: [
      {
        file: "src/compile-body.ts",
        find: '    const card = madeOf<GuardInternals>("guard", Option.some(compile.owner))(element, at);',
        replace: '    const card = madeOf<GuardInternals>("guard")(element, at);',
      },
    ],
  },
  {
    name: "foreign-action-by-name",
    tests: [CONSTRUCTION, STANDING_ORDER],
    says: "an action of another definition's operation of the same name is accepted",
    rule: "Compile R3",
    edits: [
      {
        file: "src/compile-body.ts",
        find: '    const card = madeOf<ActionInternals>("action", Option.some(compile.owner))(a, place);',
        replace: '    const card = madeOf<ActionInternals>("action")(a, place);',
      },
    ],
  },
  {
    name: "reaction-event-unchecked",
    tests: [CONSTRUCTION, STANDING_ORDER],
    says: "an onContext event of another definition is accepted",
    rule: "Compile R3",
    edits: [
      {
        file: "src/change-spec.ts",
        find: "    if (!compile.sends.has(ending.value.token))",
        replace: "    if (ending.value.token === undefined)",
      },
    ],
  },
  {
    name: "dotted-tag-split",
    tests: [CONSTRUCTION],
    says: "a failure tag holding a dot is split into two path segments",
    rule: "Compile R2; Diagnostics R2",
    edits: [
      {
        file: "src/operation-checks.ts",
        find: 'invalid(["operations", name, ...place], "WrongKind", { about: "ending" })',
        replace:
          'invalid(["operations", name, ...place.join(".").split(".")], "WrongKind", { about: "ending" })',
      },
    ],
  },
  {
    name: "send-keeps-extra-keys",
    tests: ["src/host/runtime.test.ts"],
    says: "send hands the handler a payload's undeclared keys",
    rule: "Actors R14",
    edits: [
      {
        file: "src/host/driver.ts",
        find: "admitted(event.walk, event.names, payload)",
        replace: "Option.map(admitted(event.walk, event.names, payload), () => payload)",
      },
    ],
  },
  {
    name: "bound-unchecked",
    tests: [CONSTRUCTION, STANDING_ORDER],
    says: "a partly built bound passes the operations decode",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/config.ts",
        find: "const Operations = Schema.Record(Schema.String, Bound).annotate({",
        replace: "const Operations = Schema.Record(Schema.String, Schema.Unknown).annotate({",
      },
    ],
  },
  {
    name: "ending-kind-unchecked",
    tests: [CONSTRUCTION, STANDING_ORDER, "tests/compile/corruption.test.ts"],
    says: "a hand-written ending passes the decode as a mapping",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/config.ts",
        find: 'const Ending = Schema.Union([EventToken, madeSchema(isMapping, "mapping")]).annotate({',
        replace: "const Ending = Schema.Union([EventToken, Schema.Unknown]).annotate({",
      },
    ],
  },
  {
    name: "event-payload-not-record-raw",
    tests: [CONSTRUCTION],
    says: "E.X given a payload that is no record throws a raw TypeError",
    rule: "Compile R14",
    edits: [
      {
        file: "src/events.ts",
        find: "!is(\n                        Predicate.isObject(lifted) && Object.hasOwn(lifted, name)\n                          ? lifted[name]\n                          : undefined,\n                      )",
        replace: "!is((given as Record<string, unknown>)[name])",
      },
    ],
  },
  {
    name: "send-untagged-raw",
    tests: ["src/host/runtime.test.ts"],
    says: "a send of null or a number throws a raw TypeError",
    rule: "Actors R14",
    edits: [
      {
        file: "src/host/actor-handle.ts",
        find: '      if (\n        !Predicate.isObject(safe) ||\n        !Predicate.hasProperty(safe, "_tag") ||\n        !Predicate.isString(safe._tag)\n      )',
        replace: "      if (Object.is(event, (event as Record<string, unknown>).constructor))",
      },
    ],
  },
  {
    name: "story-send-untagged-raw",
    tests: [STANDING_ORDER],
    says: "a Story step sending null throws a raw TypeError",
    rule: "Actors R14",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: '      if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))',
        replace: "      if (Object.is(event, event.constructor))",
      },
    ],
  },
  {
    name: "body-not-function-defect",
    tests: [CONSTRUCTION],
    says: "machine given no body function reports a Defect",
    rule: "Compile R2, R4",
    edits: [
      {
        file: "src/machine.ts",
        find: "  if (!Predicate.isFunction(body))",
        replace: "  if (body === null)",
      },
    ],
  },
  {
    name: "payload-not-record-admitted",
    tests: ["tests/compile/corruption.test.ts"],
    says: "a field-less event admits a payload that is no record",
    rule: "Compile R14",
    edits: [
      {
        file: "src/core/intake.ts",
        find: "  if (!(Predicate.isObject(copy) && !Predicate.isFunction(copy) && !Array.isArray(copy)))\n    return Option.none<Values>();\n\n  if (!walk.is(copy)) return Option.none<Values>();",
        replace: "  if (!walk.is(copy)) return Option.none<Values>();",
      },
    ],
  },
  {
    name: "undefined-payload-as-none",
    tests: ["tests/compile/corruption.test.ts"],
    says: "E.X(undefined) is taken as no payload",
    rule: "Compile R14",
    edits: [
      {
        file: "src/events.ts",
        find: "    const given = args.length === 0 ? {} : args[0];",
        replace: "    const given = args[0] ?? {};",
      },
    ],
  },
  {
    name: "context-mixed-provider",
    tests: ["tests/shop/context.test.ts", "tests/actors/context-slots.test.ts"],
    says: "a derived slot whose reads name two providers is accepted, so it binds one of them and reads the other from the wrong actor",
    rule: "Compile R19",
    edits: [
      {
        file: "src/flow.ts",
        find: "    else if (first !== undefined && reader.value.owner !== first.reader.owner)",
        replace: "    else if (first !== undefined && Number.isNaN(0))",
      },
    ],
  },
  {
    name: "reaction-event-unhandled",
    tests: ["tests/shop/context.test.ts"],
    says: "a reaction whose event no state handles is accepted, so each change it hears is denied unseen",
    rule: "Compile R19",
    edits: [
      {
        file: "src/change-spec.ts",
        find: "    if (!handles(tag))",
        replace: "    if (false)",
      },
    ],
  },
  {
    name: "context-read-not-token-accepted",
    tests: ["tests/actors/context-slots.test.ts"],
    says: "a derived read that is not a Flow token is dropped silently, so its select reads undefined",
    rule: "Compile R19",
    edits: [
      {
        file: "src/flow.ts",
        find: '    if (Option.isNone(reader)) findings.push(notAToken([...at, "reads", key]));',
        replace: "    if (Option.isNone(reader)) continue;",
      },
    ],
  },
  {
    name: "duplicate-reaction-accepted",
    tests: ["tests/actors/context-slots.test.ts"],
    says: "two reactions of one slot that send the same event are accepted, so their saved baselines cannot be told apart",
    rule: "Compile R19",
    edits: [
      {
        file: "src/change-spec.ts",
        find: "    if (twice)",
        replace: "    if (false)",
      },
    ],
  },
  {
    name: "start-first-finding-only",
    tests: ["tests/compile/construction-value.test.ts"],
    says: "a Runtime start raises the first finding of the app's construction, not every one",
    rule: "Types R11",
    edits: [
      {
        file: "src/host/runtime.ts",
        find: "    if (refusal !== undefined) return yield* failed(flowError([refusal, ...more]));",
        replace: "    if (refusal !== undefined) return yield* failed(flowError([refusal]));",
      },
    ],
  },
];
