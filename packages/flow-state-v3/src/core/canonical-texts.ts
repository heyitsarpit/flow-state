import { Option, Predicate, Result, SchemaAST } from "effect";
import { Canonical, CodecFailure, writeCanonical } from "./codec.ts";

type Ast = SchemaAST.AST;

// FLOW_STATE_ALLOW_UNKNOWN: a value crossing the boundary, checked by its Schema's parser.
type Value = unknown;

type Text = Result.Result<Canonical, string>;

/**
 * A walker's texts: kept by the value (`text`), as `text` would answer keeping nothing new
 * (`read`), and written whole by a walk that reads and keeps nothing (`written`); whether what
 * `text` would answer from its kept texts differs from `written` (`drifted`), none when it keeps
 * nothing it would read.
 */
export type Texts = {
  readonly text: (value: Value) => Text;
  readonly read: (value: Value) => Text;
  readonly written: (value: Value) => Text;
  readonly drifted: (value: Value) => Option.Option<boolean>;
  readonly memo: () => { readonly hits: number; readonly misses: number };
};

const reasonOf = (failure: CodecFailure) =>
  CodecFailure.$match(failure, { Malformed: ({ reason, path }) => `${reason} at ${path}` });

/**
 * An encoded form's canonical text, or why it has none.
 */
export const canonicalOf = (json: Value) =>
  Result.mapBoth(writeCanonical(json), {
    onFailure: reasonOf,
    onSuccess: (text) => new Canonical({ text }),
  });

/**
 * The item Schema of a plain container Schema, one whose encoded form is its items' encoded forms
 * under the same indexes or keys: a rest-only list, or a record keyed by plain strings, either
 * with no checks or encoding of its own.
 */
export const containerItemOf = (ast: Ast) => {
  if (ast.checks !== undefined || ast.encoding !== undefined) return Option.none<Ast>();

  if (SchemaAST.isArrays(ast))
    return ast.elements.length === 0 && ast.rest.length === 1
      ? Option.fromUndefinedOr(ast.rest[0])
      : Option.none<Ast>();

  if (SchemaAST.isObjects(ast))
    return ast.propertySignatures.length === 0 && ast.indexSignatures.length === 1
      ? Option.flatMap(Option.fromUndefinedOr(ast.indexSignatures[0]), (index) =>
          SchemaAST.isString(index.parameter) && index.parameter.encoding === undefined
            ? Option.some(index.type)
            : Option.none<Ast>(),
        )
      : Option.none<Ast>();

  return Option.none<Ast>();
};

// A container's items when every one is an object or a list, the containers `text` splices; none
// for any other value, or a list with a hole.
const objectItems = (value: Value) => {
  if (!Predicate.isObjectOrArray(value))
    return Option.none<ReadonlyArray<readonly [string, Value]>>();

  const entries = Object.entries(value);

  return entries.length > 0 &&
    (!Array.isArray(value) || entries.length === value.length) &&
    entries.every(([, item]) => Predicate.isObjectOrArray(item))
    ? Option.some<ReadonlyArray<readonly [string, Value]>>(entries)
    : Option.none<ReadonlyArray<readonly [string, Value]>>();
};

// A container of objects as its items' texts, each read by `itemText`, written in it; none when
// any item has no text alone.
const spliced = (value: Value, itemText: (item: Value) => Text) => {
  const entries = objectItems(value);

  if (Option.isNone(entries)) return Option.none();

  const parts: Array<Canonical> = [];

  for (const [, item] of entries.value) {
    const part = itemText(item);

    if (Result.isFailure(part)) return Option.none();
    parts.push(part.success);
  }

  const container = Array.isArray(value)
    ? parts
    : Object.fromEntries(entries.value.map(([key], at) => [key, parts[at]]));

  return Option.some(canonicalOf(container));
};

/**
 * A Schema's texts, from its whole value's walk (`textOf`) and its container items' own texts.
 *
 * **Details**
 *
 * A container of objects under a plain container Schema is its items' texts written in it, each
 * kept by its item, so a container with one item changed walks that item alone. Any item with no
 * text alone falls back to the whole container's walk, which names the path that fails.
 * `written` is the whole value's walk alone, so a fault in what `text` keeps never reaches it.
 */
export const textsOf = (textOf: (value: Value) => Text, items: Option.Option<Texts>) => {
  const texts = new WeakMap<WeakKey, Text>();
  const counts = { hits: 0, misses: 0 };

  const text = (value: Value) => {
    if (!Predicate.isObjectOrArray(value)) return textOf(value);

    const known = texts.get(value);

    if (known !== undefined) {
      counts.hits += 1;

      return known;
    }

    const made = Option.getOrElse(
      Option.flatMap(items, (w) => spliced(value, w.text)),
      () => textOf(value),
    );

    counts.misses += 1;
    texts.set(value, made);

    return made;
  };

  // The text `text` would answer from what it or its items keep, keeping nothing new; none when it
  // would walk the value whole.
  const held = (value: Value) =>
    Predicate.isObjectOrArray(value)
      ? Option.orElse(Option.fromUndefinedOr(texts.get(value)), () =>
          Option.flatMap(items, (w) => spliced(value, w.read)),
        )
      : Option.none<Text>();

  const read = (value: Value) => Option.getOrElse(held(value), () => textOf(value));

  const drifted = (value: Value) =>
    Option.map(held(value), (kept) => {
      const written = textOf(value);

      return Result.isSuccess(kept)
        ? !Result.isSuccess(written) || kept.success.text !== written.success.text
        : !Result.isFailure(written) || kept.failure !== written.failure;
    });

  return { text, read, written: textOf, drifted, memo: () => ({ ...counts }) } satisfies Texts;
};
