import { Hash, Option, Result, Schema } from "effect";
import { writeCanonical } from "./codec.ts";
import { type Compiled, InternalsId, Operation, Source } from "./compiled.ts";
import { byCodeUnits } from "./world.ts";

// FLOW_STATE_ALLOW_UNKNOWN: any saved leaf's Schema, read only for its encoded side.
type AnyCodec = Schema.Codec<unknown, unknown>;

/**
 * A saved leaf's encoded side as JSON Schema: what a stored text of it may hold. A Schema with no
 * JSON Schema form is signed by its absence, so the stamp still computes.
 */
export const codecSig = (codec: Schema.Top) =>
  Result.getOrElse(
    Result.try({ try: () => Schema.toJsonSchemaDocument(codec), catch: () => "opaque" }),
    () => "opaque",
  );

const sorted = <A>(entries: Iterable<readonly [string, A]>) =>
  Object.fromEntries([...entries].toSorted(([a], [b]) => byCodeUnits(a, b)));

const EMPTY_FAILURES: ReadonlyArray<string> = [];

const optionalSig = (codec: Option.Option<AnyCodec | Schema.Top>) =>
  Option.match(codec, { onNone: () => null, onSome: codecSig });

/**
 * What a machine saves, as JSON: its leaf state paths, its saved memory fields, its name's fields,
 * its context slots with their providers, its schedules' keys, reasons and selections, and its
 * operations' inputs, key fields and failure reasons. Every map is by name in code-unit order, so a
 * release that only reorders saved names signs the same; events, props, emits and guards are
 * left out.
 */
export const signatureOf = (compiled: Compiled) => {
  const fields = compiled[InternalsId].fields;

  return {
    states: [...compiled.states.values()]
      .filter((node) => node.children.length === 0)
      .map((node) => node.path)
      .toSorted(byCodeUnits),
    memory: sorted(
      fields.filter((f) => !Source.$is("Input")(f.source)).map((f) => [f.name, codecSig(f.json)]),
    ),
    name: sorted(
      fields.filter((f) => Source.$is("Input")(f.source)).map((f) => [f.name, codecSig(f.json)]),
    ),
    slots: sorted(
      [...compiled.context].map(([slot, c]) => [
        slot,
        { provider: c.provider, value: codecSig(c.json) },
      ]),
    ),
    schedules: sorted(
      [...compiled.schedules].map(([name, s]) => [
        name,
        {
          key: optionalSig(s.key),
          selection: optionalSig(s.selection),
          reasons: s.reasons.toSorted(byCodeUnits),
        },
      ]),
    ),
    operations: sorted(
      [...compiled.operations].map(([name, op]) => [
        name,
        {
          contract: op.contract,
          input: codecSig(op.inputJson),
          key: op.keyFields.toSorted(byCodeUnits),
          ...Operation.$match(op, {
            Write: ({ failure }) => ({
              failures: [...failure.keys()].toSorted(byCodeUnits),
            }),
            Read: () => ({
              failures: EMPTY_FAILURES,
            }),
            Stream: ({ delivers, position, outputJson, failure }) => ({
              delivers,
              position: Option.getOrNull(position),
              output: codecSig(outputJson),
              failures: [...failure.keys()].toSorted(byCodeUnits),
            }),
          }),
        },
      ]),
    ),
  };
};

// Each machine's stamp, computed once: a Compiled is immutable.
const stamps = new WeakMap<Compiled, string>();

/**
 * The stamp of a machine's definition: a digest of its signature's canonical text. Pure; it reads
 * no host API.
 *
 * **When to use**
 *
 * Written in every record envelope, and read only to pick a failing record's report code: a record
 * is never refused, kept or reset by its stamp.
 */
export const stampOf = (compiled: Compiled) => {
  const known = stamps.get(compiled);

  if (known !== undefined) return known;

  const stamp = Result.match(writeCanonical(signatureOf(compiled)), {
    onFailure: () => "",
    onSuccess: (text) => (Hash.string(text) >>> 0).toString(36),
  });

  stamps.set(compiled, stamp);

  return stamp;
};
