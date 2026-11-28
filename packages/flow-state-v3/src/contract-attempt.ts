import { Schema, Struct } from "effect";
import { AttemptId } from "./core/record-shape.ts";
import type { Fields } from "./contract-types.ts";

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
