import { Hash, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { encodeCanonical } from "./codec.ts";
import { EntityEnvelope } from "./entity-record.ts";
import { EntryRecord, FORMAT, PositionRecord, WorkRecord } from "./record-shape.ts";

// The Shapes' bodies as JSON Schema, digested: what a stored body of each kind may hold. The
// envelopes are left out, since each names FORMAT itself.
const bodiesDigest = () =>
  Result.map(
    encodeCanonical(
      [PositionRecord, WorkRecord, EntryRecord, EntityEnvelope].map((r) =>
        Schema.toJsonSchemaDocument(r.fields.body),
      ),
    ),
    (text) => (Hash.string(text) >>> 0).toString(36),
  );

describe("one format number for the Shapes (Records R12, I15)", () => {
  it("Records R12, I15: the pair (FORMAT, the Shapes' digest) is pinned, so a Shape change ships only with a format step, and a format step only with a Shape change", () => {
    expect({ format: FORMAT, bodies: bodiesDigest() }).toEqual({
      format: 9,
      bodies: Result.succeed("83p8uj"),
    });
  });
});
