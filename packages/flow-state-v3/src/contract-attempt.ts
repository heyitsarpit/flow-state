import { Schema, Struct } from "effect";
import { AttemptId } from "./core/record-shape.ts";
import type { Attempt as CoreAttempt, Values } from "./core/compiled.ts";
import type { Fields } from "./contract-types.ts";

/**
 * The Attempt a write commit runs as: its minted id, operation name, key, input, retry count,
 * and whether a prior attempt may have applied on the server.
 */
export type Attempt<I = Values, K = Values> = CoreAttempt<I, K>;

/**
 * Schema of a write's {@link Attempt}, carrying its {@link AttemptId} and encoded input and key so
 * memory, events or saved data can hold an Attempt across turns and reloads.
 *
 * **When to use**
 *
 * When a machine stores or passes an `Attempt` outside one transaction contract, or decodes an
 * encoded Attempt in an event or memory field.
 */
export const Attempt = Schema.Struct({
  id: AttemptId,
  operation: Schema.String,
  key: Schema.Record(Schema.String, Schema.Json),
  input: Schema.Record(Schema.String, Schema.Json),
  retryCount: Schema.Number,
  mayHaveApplied: Schema.Boolean,
});

/**
 * A write's Attempt as memory, an event or saved data holds it, decoded with the write's own input
 * and key Schemas.
 */
export const attemptSchemaOf = <F extends Fields>(
  fields: F,
  key: ReadonlyArray<keyof F & string>,
) =>
  Schema.Struct({
    id: AttemptId,
    operation: Schema.String,
    key: Schema.Struct(Struct.pick(fields, key)),
    input: Schema.Struct(fields),
    retryCount: Schema.Number,
    mayHaveApplied: Schema.Boolean,
  });
