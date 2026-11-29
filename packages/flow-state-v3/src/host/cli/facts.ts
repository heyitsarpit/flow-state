// @effect-diagnostics unstableApiUsage:off -- the facts adapter reads source files with effect/cli's FileSystem service, which Effect marks unstable.
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Option, Predicate } from "effect";
import { type Expression, parseSync } from "oxc-parser";
import { compiledOption } from "../../compiled-of.ts";
import { Action, type Compiled, Guard } from "../../core/compiled.ts";
import type { TypeFacts } from "../inspect-read.ts";
import { load } from "./discover.ts";
import { bare, declarationsOf, follow, rootsOf, type Segment } from "./locate.ts";

type Consts = ReadonlyMap<string, Expression>;

// One machine a source file exports: its Compiled, its written init and its file's consts.
type Written = { readonly compiled: Compiled; readonly init: Expression; readonly consts: Consts };

// A slot's place as path segments: `states.A.on.E[0].guard[1]` is states, A, on, E, 0, guard, 1.
// RETURN_TYPE: the path segments locate's follow reads.
const segmentsOf = (place: string): ReadonlyArray<Segment> =>
  [...place.matchAll(/([^.[\]]+)|\[(\d+)\]/gu)].map((match) =>
    match[2] === undefined ? (match[1] ?? "") : Number.parseInt(match[2], 10),
  );

// FLOW_STATE_ALLOW_UNKNOWN: an AST node's fields, read by their `type` before they are trusted.
type Field = unknown;

// Whether a field is an AST node: an oxc value with a string `type`; only expression kinds are read.
// RETURN_TYPE: a type guard states the node it narrows to.
const isNode = (field: Field): field is Expression =>
  Predicate.hasProperty(field, "type") && Predicate.isString(field.type);

// The AST nodes a field holds: itself when it is a node, each item of a list.
// RETURN_TYPE: recursive through nested lists.
const nodesIn = (field: Field): ReadonlyArray<Expression> => {
  if (Array.isArray(field)) return field.flatMap(nodesIn);

  return isNode(field) ? [field] : [];
};

// Every AST node under an expression, following a name to its file's const once.
const nodesUnder = (root: Expression, consts: Consts) => {
  const pending: Array<Expression> = [root];
  const seen = new Set<string>();
  const found: Array<Expression> = [];

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    found.push(node);

    if (node.type !== "Identifier") pending.push(...Object.values(node).flatMap(nodesIn));
    else if (!seen.has(node.name)) {
      seen.add(node.name);
      pending.push(...Option.toArray(Option.fromUndefinedOr(consts.get(node.name))));
    }
  }

  return found;
};

const isCallOf = (node: Expression, name: string) => {
  if (node.type !== "CallExpression") return false;

  const callee = bare(node.callee);

  return callee.type === "Identifier" && callee.name === name;
};

// The codes a guard's `deny("Code")` calls name, in written order, each once.
const denyCodesIn = (guard: Expression, consts: Consts) => [
  ...new Set(
    nodesUnder(guard, consts).flatMap((node) => {
      if (node.type !== "CallExpression" || !isCallOf(node, "deny")) return [];

      const [code] = node.arguments;

      return code?.type === "Literal" && Predicate.isString(code.value) ? [code.value] : [];
    }),
  ),
];

// The event an argument of `send` names: `X.E.Name` or `X.E.Name.from(...)`.
const sentEvent = (argument: Expression) => {
  const at = bare(argument);
  const member = at.type === "CallExpression" ? bare(at.callee) : at;
  const chain = member.type === "MemberExpression" && !member.computed ? member : undefined;
  const event = chain?.property.name === "from" ? chain.object : member;

  return event.type === "MemberExpression" &&
    !event.computed &&
    event.property.type === "Identifier"
    ? Option.some(event.property.name)
    : Option.none<string>();
};

// What an alternative's sends name, as one note.
const sendNote = (alternative: Expression, consts: Consts) => {
  const events = nodesUnder(alternative, consts).flatMap((node) =>
    node.type === "CallExpression" && isCallOf(node, "send")
      ? Option.toArray(
          Option.flatMap(Option.fromUndefinedOr(node.arguments[1]), (arg) =>
            arg.type === "SpreadElement" ? Option.none() : sentEvent(arg),
          ),
        )
      : [],
  );

  return events.length === 0 ? Option.none<string>() : Option.some(`sends ${events.join(", ")}`);
};

// The written expression at a place of a machine's body.
const writtenAt = (written: Written, place: string) =>
  Option.firstSomeOf(
    rootsOf(written.init).map((from) => follow(from, segmentsOf(place), written.consts)),
  ).pipe(Option.map(({ value }) => value));

const alternativesOf = (compiled: Compiled) => [
  ...[...compiled.root.values()].flat(),
  ...[...compiled.states.values()].flatMap((node) => [...node.on.values()].flat()),
  ...compiled.slots.flatMap((slot) => [...slot.exits.values(), ...slot.callbacks.values()].flat()),
];

const factsOf = (written: Written) => {
  const alternatives = alternativesOf(written.compiled);

  const denyCodes = Object.fromEntries(
    alternatives.flatMap((alternative) =>
      alternative.guards.flatMap((guard) =>
        Guard.$is("Check")(guard)
          ? Option.toArray(
              Option.map(writtenAt(written, guard.check.slot), (expression) => [
                guard.check.slot,
                denyCodesIn(expression, written.consts),
              ]),
            )
          : [],
      ),
    ),
  );

  const sends = Object.fromEntries(
    alternatives
      .filter((alternative) => alternative.actions.some(Action.$is("Send")))
      .flatMap((alternative) =>
        Option.toArray(
          Option.flatMap(writtenAt(written, alternative.at), (expression) =>
            Option.map(sendNote(expression, written.consts), (note) => [alternative.at, note]),
          ),
        ),
      ),
  );

  return { denyCodes, sends };
};

// A call of `machine`, with or without type arguments: the only place a body is written.
const MACHINE_CALL = /\bmachine\s*[<(]/u;

// Each machine a source file exports, with where it is written. A file that never calls
// `machine` writes no body a fact is read from, so it is neither loaded nor parsed.
const machinesIn = Effect.fn("machinesIn")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const read = yield* Effect.option(fs.readFileString(file));
  const text = Option.filter(read, (source) => MACHINE_CALL.test(source));

  if (Option.isNone(text)) return [];

  const namespace = yield* Effect.option(load(file, file));

  return Option.match(Option.all({ text, namespace }), {
    onNone: () => [],
    onSome: ({ text: source, namespace: exports }) => {
      const parsed = parseSync(file, source);
      const declarations = declarationsOf(parsed.program);
      const consts = new Map(declarations.map(({ name, init }) => [name, init]));

      return declarations.flatMap(({ name, init, exported }) =>
        exported
          ? Option.toArray(
              Option.map(compiledOption(exports[name]), (compiled) => ({ compiled, init, consts })),
            )
          : [],
      );
    },
  });
});

/**
 * Reads the type facts of the source files given: each guard's deny codes and each send's note,
 * by machine id and place. A guard written where the reader cannot follow it has no fact.
 */
export const typeFacts = Effect.fn("typeFacts")(function* (files: ReadonlyArray<string>) {
  const denyCodes: Record<string, TypeFacts["denyCodes"][string]> = {};
  const sends: Record<string, TypeFacts["sends"][string]> = {};

  for (const file of files)
    for (const written of yield* machinesIn(file)) {
      const facts = factsOf(written);

      denyCodes[written.compiled.id] = { ...denyCodes[written.compiled.id], ...facts.denyCodes };
      sends[written.compiled.id] = { ...sends[written.compiled.id], ...facts.sends };
    }

  return { denyCodes, sends } satisfies TypeFacts;
});

/**
 * Reads the type facts of the source files given on the host's file system.
 */
export const typeFactsOf = (files: ReadonlyArray<string>) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the Promise door Flow's tests and inspectWith callers use: a program boundary like the CLI's bin
  Effect.runPromise(typeFacts(files).pipe(Effect.provide(NodeServices.layer)));
