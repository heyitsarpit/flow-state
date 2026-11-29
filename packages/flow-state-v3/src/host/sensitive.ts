import { Option, Predicate, type Schema, SchemaAST } from "effect";
import type { Compiled, Operation } from "../core/compiled.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a node's annotations hold any key a Schema author wrote.
const marked = (annotations: Option.Option<Readonly<Record<string, unknown>>>) =>
  Option.exists(annotations, (a) => a["sensitive"] === true);

/**
 * Whether a Schema node marks its value sensitive: annotated `sensitive: true` (on the node or on
 * any of its checks, so a check added after the annotation keeps it), or a `Schema.Redacted` node.
 */
export const isSensitiveAst = (ast: SchemaAST.AST) =>
  marked(Option.fromUndefinedOr(ast.annotations)) ||
  (ast.checks ?? []).some((check) => marked(Option.fromUndefinedOr(check.annotations))) ||
  (SchemaAST.isDeclaration(ast) && SchemaAST.resolve(ast)?.["expected"] === "Redacted");

// The node a value of this Schema is read through: a Suspend's target, or the struct a class
// declares its fields with.
// RETURN_TYPE: recursive through suspended Schemas and class declarations.
const settled = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (SchemaAST.isSuspend(ast)) return settled(ast.thunk());

  const [fields, ...more] = SchemaAST.isDeclaration(ast) ? ast.typeParameters : [];

  return fields !== undefined && more.length === 0 && SchemaAST.isObjects(fields) ? fields : ast;
};

/**
 * The property signatures of a struct Schema, by name; none for any other Schema.
 */
export const propertiesOf = (ast: SchemaAST.AST) => {
  const node = settled(ast);

  return new Map(
    SchemaAST.isObjects(node)
      ? node.propertySignatures.flatMap((p) =>
          Predicate.isString(p.name) ? [[p.name, p.type] as const] : [],
        )
      : [],
  );
};

/**
 * Whether any node of a Schema, at any depth, marks a value sensitive.
 */
export const holdsSensitive = (ast: SchemaAST.AST) => {
  const seen = new Set<SchemaAST.AST>();
  const pending = [ast];

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isSensitiveAst(node)) return true;

    if (!seen.has(node)) {
      seen.add(node);
      pending.push(...childrenOf(node));
    }
  }

  return false;
};

const NO_CHILDREN: ReadonlyArray<SchemaAST.AST> = [];

// The nodes under a node a value may be read through, its encoded side's included: a mark on what
// a transform decodes from marks the value it decodes to.
const childrenOf = (ast: SchemaAST.AST) => [...ownChildrenOf(ast), ...encodedOf(ast)];

const encodedOf = (ast: SchemaAST.AST) => (ast.encoding ?? NO_LINKS).map((link) => link.to);

const NO_LINKS: ReadonlyArray<SchemaAST.Link> = [];

const ownChildrenOf = (ast: SchemaAST.AST) => {
  if (SchemaAST.isObjects(ast))
    return [
      ...ast.propertySignatures.map((p) => p.type),
      ...ast.indexSignatures.flatMap((s) => [s.parameter, s.type]),
    ];

  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest];

  if (SchemaAST.isUnion(ast)) return ast.types;

  if (SchemaAST.isSuspend(ast)) return [ast.thunk()];

  return SchemaAST.isDeclaration(ast) ? ast.typeParameters : NO_CHILDREN;
};

/**
 * Each field of a struct Schema by name with whether it holds a sensitive value.
 */
export const fieldsOf = (schema: Schema.Top, names: ReadonlyArray<string>) => {
  const properties = propertiesOf(schema.ast);

  return names.map((name) => ({
    name,
    sensitive: Option.match(Option.fromUndefinedOr(properties.get(name)), {
      onNone: () => false,
      onSome: holdsSensitive,
    }),
  }));
};

/**
 * Whether a machine's transferred parts hold a sensitive value: its memory (its name's input among
 * it), a schedule's key, a context slot's selection (the `seen` it saves), or the same of a
 * fragment it places, at any depth.
 */
// RETURN_TYPE: recursive through the fragments a machine places.
export const holdsSensitiveParts = (compiled: Compiled): boolean =>
  holdsSensitive(compiled.memory.ast) ||
  [...compiled.schedules.values()].some((s) =>
    Option.exists(s.key, (key) => holdsSensitive(key.ast)),
  ) ||
  [...compiled.context.values()].some((slot) => holdsSensitive(slot.json.ast)) ||
  compiled.slots.some((slot) => holdsSensitiveParts(slot.fragment));

/**
 * What of a stream's saved row its Schemas mark sensitive: its key text, its latest value, its
 * position.
 */
export const sensitiveStream = (op: Extract<Operation, { readonly _tag: "Stream" }>) => ({
  key: holdsSensitive(op.key.ast),
  last: holdsSensitive(op.outputJson.ast),
  at:
    holdsSensitive(op.outputJson.ast) ||
    Option.exists(op.position, (field) =>
      Option.exists(
        Option.fromUndefinedOr(propertiesOf(op.outputJson.ast).get(field)),
        holdsSensitive,
      ),
    ),
});
