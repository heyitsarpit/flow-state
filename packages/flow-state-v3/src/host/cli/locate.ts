// @effect-diagnostics unstableApiUsage:off -- the source adapter reads a project's files with effect/cli's FileSystem and Path services, which Effect marks unstable.
import { Effect, FileSystem, Option, Path, Predicate } from "effect";
import {
  type Argument,
  type Expression,
  type ObjectProperty,
  parseSync,
  type Program,
} from "oxc-parser";
import { isMade } from "../../made.ts";
import { compiledOption } from "../../compiled-of.ts";
import { insideRoot, load } from "./discover.ts";

/**
 * Where a finding's owner is written: the project file, relative to its root, the export that
 * holds the value, and the line of the finding's key when the reader can follow its path there.
 */
export type Location = {
  readonly file: string;
  readonly export: string;
  readonly line: Option.Option<number>;
};

/**
 * Located source position and 1–2 source lines of a machine or fragment rule.
 */
export type RuleLocation = {
  readonly file: string;
  readonly line: number;
  readonly snippet: ReadonlyArray<{ readonly number: number; readonly text: string }>;
};

export type Segment = string | number;

type Consts = ReadonlyMap<string, Expression>;

// One exported value of a project module: its file, its export's name, its written init, the
// file's own consts and its text.
type Written = {
  readonly file: string;
  readonly name: string;
  readonly init: Expression;
  readonly consts: Consts;
  readonly text: string;
};

// The expression under parentheses, a type assertion, a satisfies or a non-null assertion.
// RETURN_TYPE: recursive through nested wrappers.
export const bare = (expression: Expression): Expression =>
  expression.type === "ParenthesizedExpression" ||
  expression.type === "TSAsExpression" ||
  expression.type === "TSSatisfiesExpression" ||
  expression.type === "TSNonNullExpression"
    ? bare(expression.expression)
    : expression;

// RETURN_TYPE: a type guard states the type it narrows to.
const isExpression = (argument: Argument): argument is Expression =>
  argument.type !== "SpreadElement";

const writtenArguments = (call: Expression) =>
  call.type === "CallExpression" ? call.arguments.filter(isExpression).map(bare) : [];

// What a function returns, when it returns one expression.
const returned = (expression: Expression) => {
  if (expression.type !== "ArrowFunctionExpression" && expression.type !== "FunctionExpression")
    return Option.none<Expression>();

  const body = expression.body;

  if (body === null || body.type !== "BlockStatement") return Option.fromNullishOr(body);

  const last = body.body.findLast((statement) => statement.type === "ReturnStatement");

  return Option.fromNullishOr(last?.type === "ReturnStatement" ? last.argument : null);
};

// The object or array an expression writes, through what a function returns, a call's first
// object argument or a file's own const; none when it is computed.
// RETURN_TYPE: recursive through functions and consts.
const objectOf = (value: Expression, consts: Consts, depth: number): Option.Option<Expression> => {
  const at = bare(value);

  if (depth > 16) return Option.none();

  if (at.type === "ObjectExpression" || at.type === "ArrayExpression") return Option.some(at);

  if (at.type === "Identifier")
    return Option.flatMap(Option.fromUndefinedOr(consts.get(at.name)), (init) =>
      objectOf(init, consts, depth + 1),
    );

  if (at.type === "CallExpression") {
    const [only, ...more] = writtenArguments(at);

    return only?.type === "ObjectExpression" && more.length === 0
      ? Option.some<Expression>(only)
      : Option.none<Expression>();
  }

  return Option.flatMap(returned(at), (body) => objectOf(body, consts, depth + 1));
};

// A property's written key; none when it is computed.
const keyName = (property: ObjectProperty) => {
  if (property.computed) return Option.none<string>();

  const key = property.key;

  if (key.type === "Identifier") return Option.some(key.name);

  return key.type === "Literal" && Predicate.isString(key.value)
    ? Option.some(key.value)
    : Option.none<string>();
};

type Stepped = { readonly value: Expression; readonly start: number };

// A step by an index: an array's element; on an object, a single alternative written without its
// list, so the step stays.
const stepIndex = (at: Expression, index: number) => {
  const element = at.type === "ArrayExpression" ? at.elements[index] : null;

  if (element !== null && element !== undefined && isExpression(element))
    return Option.some<Stepped>({ value: element, start: element.start });

  return at.type === "ObjectExpression" && index === 0
    ? Option.some<Stepped>({ value: at, start: at.start })
    : Option.none<Stepped>();
};

// A step by a name: the last written property of that name, read at its key; none when a spread
// or a computed key after it may write the name again.
const stepName = (at: Expression, name: string) => {
  const properties = at.type === "ObjectExpression" ? at.properties : [];

  const n = properties.findLastIndex(
    (p) => p.type === "Property" && Option.contains(keyName(p), name),
  );

  const found = properties[n];

  const overwritten = properties
    .slice(n + 1)
    .some((p) => p.type === "SpreadElement" || Option.isNone(keyName(p)));

  return found?.type === "Property" && !overwritten
    ? Option.some<Stepped>({ value: found.value, start: found.key.start })
    : Option.none<Stepped>();
};

const step = (at: Expression, segment: Segment) =>
  Predicate.isNumber(segment) ? stepIndex(at, segment) : stepName(at, segment);

// The offset of the key a path ends at, read down from an expression; none when a step is
// computed or missing.
const followDirect = (from: Expression, path: ReadonlyArray<Segment>, consts: Consts) =>
  path.reduce<Option.Option<Stepped>>(
    (reached, segment, i) =>
      Option.flatMap(i === 0 ? Option.some({ value: from, start: from.start }) : reached, (at) =>
        Option.flatMap(objectOf(at.value, consts, 0), (object) => step(object, segment)),
      ),
    Option.none(),
  );

export const follow = (from: Expression, path: ReadonlyArray<Segment>, consts: Consts) => {
  const direct = followDirect(from, path, consts);

  if (Option.isSome(direct) || path[0] !== "rules") return direct;

  return followDirect(from, path.slice(1), consts);
};

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

// A machine's definition path: its rules build if chained, its body first, then its definition's
// config; any other value's own init.
// RETURN_TYPE: recursive through chained `.rules(...)` calls.
export const rootsOf = (init: Expression): ReadonlyArray<Expression> => {
  const node = bare(init);

  if (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "rules"
  ) {
    return [...writtenArguments(node).toReversed(), ...rootsOf(node.callee.object)];
  }

  const written = writtenArguments(node);

  return written.length === 0 ? [init] : written.toReversed();
};

export const declarationsOf = (program: Program) =>
  program.body.flatMap((statement) => {
    const exported = statement.type === "ExportNamedDeclaration";
    const declaration = exported ? statement.declaration : statement;

    return declaration?.type === "VariableDeclaration"
      ? declaration.declarations.flatMap((d) =>
          d.id.type === "Identifier" && d.init !== null
            ? [{ name: d.id.name, init: d.init, exported }]
            : [],
        )
      : [];
  });

// The relative modules a file imports or re-exports values from.
const importsOf = (program: Program) =>
  program.body
    .flatMap((statement) => {
      if (statement.type === "ImportDeclaration" && statement.importKind !== "type")
        return [statement.source.value];

      if (statement.type === "ExportAllDeclaration" && statement.exportKind !== "type")
        return [statement.source.value];

      return statement.type === "ExportNamedDeclaration" &&
        statement.source !== null &&
        statement.exportKind !== "type"
        ? [statement.source.value]
        : [];
    })
    .filter((specifier) => specifier.startsWith("./") || specifier.startsWith("../"));

const inside = (path: Path.Path, root: string, file: string) =>
  file !== root &&
  insideRoot(path, root, file) &&
  !path.relative(root, file).split(path.sep).includes("node_modules");

// One project module, parsed: none when it cannot be read or parsed.
const parsed = Effect.fn("parsed")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* Effect.option(fs.readFileString(file));

  return Option.flatMap(text, (source) => {
    const result = parseSync(file, source);

    return result.errors.length === 0
      ? Option.some({ text: source, program: result.program })
      : Option.none();
  });
});

// A module's own exported consts, each with the value its namespace holds under that name; an
// alias of another const is not where a value is written.
const writtenIn = Effect.fn("writtenIn")(function* (
  root: string,
  file: string,
  module: { readonly text: string; readonly program: Program },
) {
  const path = yield* Path.Path;
  const namespace = yield* Effect.option(load(file, file));
  const declarations = declarationsOf(module.program);
  const consts = new Map(declarations.map(({ name, init }) => [name, init]));

  return Option.toArray(namespace).flatMap((exports) =>
    declarations
      .filter(({ exported, init }) => exported && bare(init).type !== "Identifier")
      .map(({ name, init }) => ({
        value: exports[name],
        written: { file: path.relative(root, file), name, init, consts, text: module.text },
      })),
  );
});

// The Flow id of a value a definition names by id alone: a trait's, a subroutine's or a
// contract's.
// FLOW_STATE_ALLOW_UNKNOWN: a value a module exports.
const namedId = (value: unknown) => {
  if (
    Predicate.isObject(value) &&
    (isMade("fragment")(value) || isMade("contract")(value)) &&
    Predicate.hasProperty(value, "id") &&
    Predicate.isString(value.id)
  )
    return Option.some(value.id);

  if (Predicate.isObject(value) && isMade("machine")(value))
    return Option.map(compiledOption(value), (c) => c.id);

  return Option.none<string>();
};

// Every project module the config reaches through value imports inside the root, parsed, in the
// order they are read.
const modulesFrom = Effect.fn("modulesFrom")(function* (root: string, entry: string) {
  const path = yield* Path.Path;
  const read = new Set<string>();
  const pending = [entry];

  const found: Array<{
    readonly file: string;
    readonly module: { readonly text: string; readonly program: Program };
  }> = [];

  // The modules a parsed file imports inside the root.
  const importedBy = (file: string, program: Program) =>
    importsOf(program)
      .map((specifier) => path.resolve(path.dirname(file), specifier))
      .filter((target) => inside(path, root, target));

  for (let file = pending.pop(); file !== undefined; file = pending.pop())
    if (!read.has(file)) {
      read.add(file);

      const module = yield* parsed(file);

      if (Option.isSome(module)) {
        pending.push(...importedBy(file, module.value.program));
        found.push({ file, module: module.value });
      }
    }

  return found;
});

/**
 * Every project source file the config reaches through value imports inside the root: the files
 * the type facts are read from.
 */
export const sourcesFrom = Effect.fn("sourcesFrom")(function* (root: string, entry: string) {
  return (yield* modulesFrom(root, entry)).map(({ file }) => file);
});

// Every export of the project's modules the config reaches through value imports inside the root,
// in the order they are read: each with the value its namespace holds and where it is written.
const exportsFrom = Effect.fn("exportsFrom")(function* (root: string, entry: string) {
  const found: Array<Effect.Success<ReturnType<typeof writtenIn>>[number]> = [];

  for (const { file, module } of yield* modulesFrom(root, entry))
    found.push(...(yield* writtenIn(root, file, module)));

  return found;
});

/**
 * The source adapter: reads the project's own modules the config imports, follows their value
 * imports inside the root, and finds a value Flow made among their own exports: a machine or an app
 * by identity, a trait, a subroutine or a contract by its id. It reads a finding's line along the
 * definition path: the machine's body, then its definition, a step per path segment through
 * written keys; a key computed by a helper or a spread has no line. The first export read of a
 * value or an id is the one named.
 */
export const locator = Effect.fn("locator")(function* (root: string, entry: string) {
  // FLOW_STATE_ALLOW_UNKNOWN: a value a module exports, found by identity.
  const written = new Map<unknown, Written>();
  const byId = new Map<string, Written>();

  for (const found of (yield* exportsFrom(root, entry)).toReversed()) {
    written.set(found.value, found.written);

    const id = namedId(found.value);

    if (Option.isSome(id)) byId.set(id.value, found.written);
  }

  const locationOf = (w: Written, at: ReadonlyArray<Segment>) =>
    ({
      file: w.file,
      export: w.name,
      line: Option.map(
        Option.firstSomeOf(rootsOf(w.init).map((from) => follow(from, at, w.consts))),
        ({ start }) => lineAt(w.text, start),
      ),
    }) satisfies Location;

  const ruleOf = (w: Written, ruleName: string) => {
    const found = Option.firstSomeOf(
      rootsOf(w.init).flatMap((from) => [
        follow(from, ["invariants", ruleName], w.consts),
        follow(from, ["turns", ruleName], w.consts),
      ]),
    );

    return Option.map(found, ({ value, start }) => {
      const line = lineAt(w.text, start);
      const endOffset = value.end > start ? value.end - 1 : value.end;
      const endLine = lineAt(w.text, endOffset);
      const lines = w.text.split("\n");
      const lastLine = Math.min(lines.length, Math.max(line, Math.min(endLine, line + 1)));
      const rawSlice = lines.slice(line - 1, lastLine);

      const indent = rawSlice.reduce((min, text) => {
        const trimmed = text.trimStart();

        return trimmed === "" ? min : Math.min(min, text.length - trimmed.length);
      }, Infinity);

      const strip = Number.isFinite(indent) ? indent : 0;

      return {
        file: w.file,
        line,
        snippet: rawSlice.map((text, offset) => ({
          number: line + offset,
          text: text.slice(strip),
        })),
      };
    });
  };

  return {
    // FLOW_STATE_ALLOW_UNKNOWN: a value a module exports, found by identity.
    of: (value: unknown, at: ReadonlyArray<Segment>) =>
      Option.map(Option.fromUndefinedOr(written.get(value)), (w) => locationOf(w, at)),
    named: (id: string, at: ReadonlyArray<Segment>) =>
      Option.map(Option.fromUndefinedOr(byId.get(id)), (w) => locationOf(w, at)),
    // FLOW_STATE_ALLOW_UNKNOWN: a value a module exports, found by identity.
    rule: (value: unknown, ruleName: string) =>
      Option.flatMap(Option.fromUndefinedOr(written.get(value)), (w) => ruleOf(w, ruleName)),
    ruleNamed: (id: string, ruleName: string) =>
      Option.flatMap(Option.fromUndefinedOr(byId.get(id)), (w) => ruleOf(w, ruleName)),
  };
});
