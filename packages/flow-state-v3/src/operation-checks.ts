import { Option, SchemaAST } from "effect";
import { endingOf } from "./events.ts";
import { isUncertain } from "./config.ts";
import { invalid } from "./error.ts";
import { checkName } from "./construction.ts";
import { type Bound, endingsOf } from "./contract.ts";
import type { EventFields } from "./definition.ts";
import type { Finding } from "./error.ts";

const endingFindings = (
  name: string,
  bound: Bound,
  internal: Readonly<Record<string, EventFields>>,
) =>
  endingsOf(bound).flatMap(([place, e]) =>
    Option.match(endingOf(e), {
      onNone: () => [invalid(["operations", name, ...place], "WrongKind", { about: "ending" })],
      onSome: ({ event }) =>
        Object.hasOwn(internal, event)
          ? []
          : [
              invalid(["operations", name, ...place], "UnknownEvent", {
                about: "internalEvent",
                name: event,
              }),
            ],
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

// RETURN_TYPE: the findings this construction reports, in walk order.
export const operationFindings = (
  operations: Readonly<Record<string, Bound>>,
  internal: Readonly<Record<string, EventFields>>,
): Array<Finding> => {
  const writes = new Map<string, string>();

  return Object.entries(operations).flatMap(([name, bound]) => {
    const at = ["operations", name];
    const found: Array<Finding> = [...checkName(name, at)];

    found.push(...keyFieldFindings(name, bound), ...endingFindings(name, bound, internal));

    if (bound.kind === "write") {
      const event = Option.getOrElse(
        Option.map(endingOf(bound.unknown), (e) => e.event),
        () => "",
      );

      const target = internal[event];

      if (target !== undefined && !isUncertain(target))
        found.push({
          code: "UnknownNotUncertain",
          path: [...at, "unknown"],
          details: { name, other: event },
        });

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
