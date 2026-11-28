import { Predicate, Schema } from "effect";

// Readers the entity-store suites share: a deleted record's view, a Date from milliseconds, and the
// claims a decoded work record holds wherever its shape keeps them.

const DeletedView = Schema.TaggedStruct("Deleted", { uncertain: Schema.Boolean });

export const isDeleted = Schema.is(DeletedView);

export const SavedTombstone = Schema.TaggedStruct("Tombstone", { version: Schema.Number });

export const isTombstone = Schema.is(SavedTombstone);

export const SavedHeld = Schema.TaggedStruct("Held", {
  fields: Schema.Record(Schema.String, Schema.Json),
});

export const millis = Schema.decodeUnknownSync(Schema.DateFromMillis);

// Every claim inside a decoded work record body, wherever its shape keeps a `claims` list.
// FLOW_STATE_ALLOW_UNKNOWN: a decoded work record body, walked whatever its shape.
export const claimsIn = (body: unknown) => {
  // FLOW_STATE_ALLOW_UNKNOWN: a saved claim, kept as the record holds it.
  const found: Array<{ readonly [field: string]: unknown }> = [];
  const stack = [body];

  // FLOW_STATE_ALLOW_UNKNOWN: one value of the body, a list, an object or a leaf.
  const children = (next: unknown) => {
    if (Predicate.isIterable(next) && !Predicate.isString(next)) return Array.from(next);

    if (!Predicate.isObject(next)) return [];

    if ("claims" in next && Array.isArray(next.claims))
      found.push(...next.claims.filter(Predicate.isObject));

    return Object.values(next);
  };

  while (stack.length > 0) stack.push(...children(stack.pop()));

  return found;
};
