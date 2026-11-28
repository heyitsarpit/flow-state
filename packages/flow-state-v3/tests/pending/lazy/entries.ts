import { Schema } from "effect";
import type { RuntimeCut } from "../../../src/host/inspect.ts";

const EntriesCut = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({ id: Schema.String, state: Schema.Literals(["Inactive", "Adopted"]) }),
  ),
});

/**
 * Each lazy entry's state in a runtime cut, by id (Host R21's `entries`), decoded, so a check
 * reads it with no cast.
 */
export const entriesOf = (cut: RuntimeCut) =>
  Object.fromEntries(
    Schema.decodeUnknownSync(EntriesCut)(cut).entries.map((e) => [e.id, e.state] as const),
  );

/**
 * The stored texts whose key names `machine`, by key.
 */
export const storedOf = (stored: ReadonlyMap<string, string>, machine: string) =>
  new Map([...stored].filter(([key]) => key.includes(`/${machine}/`)));
