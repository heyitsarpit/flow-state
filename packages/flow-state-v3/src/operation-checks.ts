import type { BoundInternals } from "./contract-types.ts";
import { Option, Result, SchemaAST } from "effect";
import { endingOf } from "./events.ts";
import { isUncertain } from "./config.ts";
import { invalid } from "./error.ts";
import { checkName, schemaOfField } from "./construction.ts";
import type { MemoryConfig } from "./definition.ts";
import { type Bound, endingsOf, isUnknownRecord } from "./contract.ts";
import type { EventFields } from "./definition.ts";
import type { Finding } from "./error.ts";
import { UNKNOWN_TAGS } from "./core/vocabulary.ts";
import { checkCallbackArg } from "./handles.ts";
import { internalsOf, isMade } from "./made.ts";

const unknownFindings = (
  name: string,
  // FLOW_STATE_ALLOW_UNKNOWN: authored operation unknown entry is decoded dynamically.
  raw: unknown,
  internal: Readonly<Record<string, EventFields>>,
  at: ReadonlyArray<string>,
) => {
  if (isMade("ignore")(raw)) return [];

  // FLOW_STATE_ALLOW_UNKNOWN: an ending target in a dynamic record entry.
  const checkUncertain = (targetToken: unknown) => {
    const event = Option.getOrElse(
      Option.map(endingOf(targetToken), (e) => e.event),
      () => "",
    );

    const target = internal[event];

    return target !== undefined && !isUncertain(target)
      ? [
          {
            code: "UnknownNotUncertain",
            path: [...at, "unknown"],
            details: { name, other: event },
          } satisfies Finding,
        ]
      : [];
  };

  if (!isUnknownRecord(raw)) return checkUncertain(raw);

  const found: Array<Finding> = [];

  for (const key of Object.keys(raw))
    if (key !== "otherwise" && !UNKNOWN_TAGS.has(key))
      found.push(invalid([...at, "unknown", key], "UnknownField", { about: "ending" }));

  if (raw.otherwise === undefined)
    found.push(invalid([...at, "unknown"], "MissingField", { about: "unknownOtherwise" }));

  for (const [, entry] of Object.entries(raw))
    if (entry !== undefined && !isMade("ignore")(entry)) found.push(...checkUncertain(entry));

  return found;
};

// FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole beside its finding.
type CauseValue = unknown;

const endingFindings = (
  name: string,
  bound: Bound,
  internal: Readonly<Record<string, EventFields>>,
  causes: Array<CauseValue>,
) =>
  endingsOf(bound).flatMap(([place, e]) =>
    // A domain entry may ignore its data: the store has its records whatever the machine hears.
    isMade("ignore")(e) && Option.isSome(internalsOf<BoundInternals>("bound", bound).domain)
      ? []
      : Option.match(endingOf(e), {
          onNone: () => [invalid(["operations", name, ...place], "WrongKind", { about: "ending" })],
          onSome: ({ event, from }) => {
            if (Option.isSome(from)) {
              const checked = checkCallbackArg(
                from.value,
                ["operations", name, ...place],
                "ending",
              );

              if (Result.isFailure(checked)) {
                if (Option.isSome(checked.failure.thrown))
                  causes.push(checked.failure.thrown.value);

                return checked.failure.findings;
              }
            }

            return Object.hasOwn(internal, event)
              ? []
              : [
                  invalid(["operations", name, ...place], "UnknownEvent", {
                    about: "internalEvent",
                    name: event,
                  }),
                ];
          },
        }),
  );

// RETURN_TYPE: the findings this construction reports: a key field outside the input, or one that may be absent.
const keyFieldFindings = (name: string, bound: Bound): Array<Finding> => {
  const ast = SchemaAST.toType(bound.input.ast);
  const fields = SchemaAST.isObjects(ast) ? ast.propertySignatures : [];
  const names = fields.map((p) => String(p.name));

  const outside = bound.key
    .filter((key) => !names.includes(key))
    .map((key) =>
      invalid(["operations", name, "key", key], "KeyOutsideInput", { name, other: key }),
    );

  return [
    ...outside,
    ...fields
      .filter((p) => bound.key.includes(String(p.name)) && SchemaAST.isOptional(p.type))
      .map((p) => keyOptional(name, String(p.name))),
  ];
};

// RETURN_TYPE: the Finding protocol the caller collects.
const keyOptional = (name: string, field: string): Finding => ({
  code: "KeyFieldOptional",
  path: ["operations", name, "key", field],
  details: { name, other: field },
});

const isValidFillsAst = (ast: SchemaAST.AST) => {
  const unwrapped = SchemaAST.toType(ast);

  if (
    SchemaAST.isArrays(unwrapped) ||
    SchemaAST.isObjects(unwrapped) ||
    SchemaAST.isNumber(unwrapped)
  )
    return true;

  if (SchemaAST.isUnion(unwrapped)) {
    const branches = unwrapped.types.filter(
      (branch) => !SchemaAST.isUndefined(branch) && !SchemaAST.isVoid(branch),
    );

    return branches.length > 0 && branches.every(isValidFillsAst);
  }

  return false;
};

const streamFillsFindings = (name: string, bound: Bound, memory: Option.Option<MemoryConfig>) => {
  if (bound.kind !== "stream" || Option.isNone(bound.fills) || Option.isNone(memory)) return [];

  const fieldName = bound.fills.value;

  if (!Object.hasOwn(memory.value, fieldName))
    return [
      invalid(["operations", name, "fills"], "WrongKind", {
        about: "memoryField",
        name: fieldName,
      }),
    ];

  const field = memory.value[fieldName];

  if (field === undefined || !isValidFillsAst(schemaOfField(field).ast))
    return [
      invalid(["operations", name, "fills"], "WrongKind", {
        about: "memoryField",
        name: fieldName,
      }),
    ];

  return [];
};

// RETURN_TYPE: the findings this construction reports, in walk order.
export const operationFindings = (
  operations: Readonly<Record<string, Bound>>,
  internal: Readonly<Record<string, EventFields>>,
  causes: Array<CauseValue> = [],
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- optional definition memory config defaults to absent
  memory?: MemoryConfig,
): Array<Finding> => {
  const writes = new Map<string, string>();
  const filled = new Map<string, string>();

  return Object.entries(operations).flatMap(([name, bound]) => {
    const at = ["operations", name];
    const found: Array<Finding> = [...checkName(name, at)];

    found.push(
      ...keyFieldFindings(name, bound),
      ...streamFillsFindings(name, bound, Option.fromUndefinedOr(memory)),
      ...endingFindings(name, bound, internal, causes),
    );

    if (bound.kind === "stream" && Option.isSome(bound.fills)) {
      const first = filled.get(bound.fills.value);

      if (first !== undefined)
        found.push(
          invalid(["operations", name, "fills"], "SharedFills", { name, other: bound.fills.value }),
        );
      else filled.set(bound.fills.value, name);
    }

    if (bound.kind === "write") {
      found.push(...unknownFindings(name, bound.unknown, internal, at));

      const first = writes.get(bound.contract);

      if (first !== undefined)
        found.push({
          code: "SharedContract",
          path: at,
          details: { contract: bound.contract, first, name },
        });
      else writes.set(bound.contract, name);
    }

    return found;
  });
};
