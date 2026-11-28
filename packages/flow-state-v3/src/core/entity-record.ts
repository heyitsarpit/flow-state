import { Brand, Data, Option, Predicate, Result, Schema } from "effect";
import { decodeCanonical, encodeCanonical } from "./codec.ts";
import type { Values } from "./compiled-slots.ts";
import type { EntityMeta } from "./entity-meta.ts";
import type { ActorId, AttemptId, CallId, Lane, LaneId } from "./world.ts";

/**
 * A record's key in a Runtime: its entity and its key's canonical text, as its saved record is
 * keyed (`entity/<entity>|<key text>`). Made only by {@link entityKeyOf}.
 */
export type EntityKey = string & Brand.Brand<"flow-state/EntityKey">;

const entityKeyBrand = Brand.nominal<EntityKey>();

const ENTITY = "entity/";

/**
 * The key a record is kept and saved under.
 */
export const entityKeyOf = (entity: string, keyText: string) =>
  entityKeyBrand(`${ENTITY}${entity}|${keyText}`);

/**
 * Whether a stored key is an entity record's.
 */
export const isEntityRecordKey = (stored: string) => stored.startsWith(ENTITY);

/**
 * What a write's head claims of one record: its key, whether it patches some fields or deletes
 * the record, and the version it was predicted over. Never a predicted value.
 */
export type Claim = {
  readonly entity: string;
  readonly keyText: string;
  readonly kind: "Patch" | "Delete";
  readonly fields: ReadonlyArray<string>;
  // FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type.
  readonly basedOn: Option.Option<unknown>;
  // The fields whose prediction faulted when the head was made: shown as the value beneath.
  // Never saved: a restored claim predicts nothing.
  readonly uncomputed: ReadonlyArray<string>;
  // Whether it was sent over a base a read or a frame had already moved, so a success contradicts
  // its guard. Never saved.
  readonly staleBase: boolean;
};

/**
 * One confirmed field: its value, the version it was confirmed at, the position in the
 * Runtime's order its data was asked at, and the mint position below which a claim's prediction
 * of it is retired by a confirmed settlement.
 */
export type ConfirmedField = {
  // FLOW_STATE_ALLOW_UNKNOWN: a field's value has its field's type.
  readonly value: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type.
  readonly version: Option.Option<unknown>;
  readonly position: number;
  readonly settled: number;
  // The position a contest of an equal version opened at: the store's value stays shown until an
  // answer asked at or after it lands.
  readonly contested: Option.Option<number>;
};

/**
 * A record the store holds: present with its confirmed fields, or a tombstone a confirmed delete
 * left.
 *
 * **Details**
 *
 * `unconfirmed` names fields the server has not confirmed since a write's success left them
 * predicted, or a gap, each with the position it became so: a read asked after it confirms it; `unheldSince` is when no answer, claim or mark last held it.
 */
export type EntityRecord = Data.TaggedEnum<{
  Present: {
    entity: string;
    keyText: string;
    key: Values;
    fields: ReadonlyMap<string, ConfirmedField>;
    unconfirmed: ReadonlyMap<string, number>;
    // The position a read or a frame last changed its version at: a waiting write made before it
    // is not rebased over a change no earlier write in its queue made.
    foreignAt: number;
  };
  Tombstone: {
    entity: string;
    keyText: string;
    key: Values;
    // FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type.
    version: Option.Option<unknown>;
    position: number;
  };
}>;

/**
 * Constructors and matchers for {@link EntityRecord}.
 */
export const EntityRecord = Data.taggedEnum<EntityRecord>();

/**
 * A write's place in a record's queue: its lane and Attempt, and its mint position.
 */
export type QueueEntry = {
  readonly lane: LaneId;
  readonly attempt: AttemptId;
  readonly seq: number;
};

/**
 * A record's uncertainty about one write: held while its unknown is kept, given up once released
 * (still uncertain, asking one read), then quiet (unconfirmed on the fields it touched) until a
 * guarded proof.
 */
export type EntityMark = Data.TaggedEnum<{
  Held: {
    attempt: AttemptId;
    lane: LaneId;
    actor: ActorId;
    operation: string;
    fields: ReadonlyArray<string>;
    // FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type.
    basedOn: Option.Option<unknown>;
    guarded: boolean;
    contract: string;
    removal: boolean;
    // Whether its prediction still shows: until its record's forced repair settles or a reload.
    predicting: boolean;
    givenUpAt: Option.Option<number>;
  };
  Quiet: {
    attempt: AttemptId;
    fields: ReadonlyArray<string>;
    // FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type.
    basedOn: Option.Option<unknown>;
    guarded: boolean;
    contract: string;
    removal: boolean;
  };
}>;

/**
 * Constructors and matchers for {@link EntityMark}.
 */
export const EntityMark = Data.taggedEnum<EntityMark>();

/**
 * A record's forced repair: asking, with how many asks were made and when the running one was
 * asked, or overdue once its asks ran out.
 */
export type ForcedRepair = Data.TaggedEnum<{
  Asking: { asks: number; askedAt: number };
  Overdue: {};
}>;

/**
 * Constructors and matchers for {@link ForcedRepair}.
 */
export const ForcedRepair = Data.taggedEnum<ForcedRepair>();

/**
 * Everything the entity store holds, one owner's facts: records, record queues, marks and forced
 * repairs, with a revision every change bumps.
 */
export type EntityStoreState = {
  readonly records: ReadonlyMap<EntityKey, EntityRecord>;
  readonly queues: ReadonlyMap<EntityKey, ReadonlyArray<QueueEntry>>;
  readonly marks: ReadonlyMap<EntityKey, ReadonlyArray<EntityMark>>;
  readonly forced: ReadonlyMap<EntityKey, ForcedRepair>;
  readonly calls: ReadonlyMap<CallId, StoreCall>;
  readonly kept: ReadonlyArray<KeptClaim>;
  // Unversioned records with a sent write no frame has echoed yet, by the Attempts still out; an
  // entry whose Attempts were let go stays until a read asked after lands.
  readonly unechoed: ReadonlyMap<EntityKey, ReadonlyArray<AttemptId>>;
  // List reads whose answer broke its declared order: server-ranked for the rest of the Runtime.
  readonly serverRanked: ReadonlySet<string>;
  // Records no answer, claim or mark holds, by when they were last held: each is collected one
  // `entityGcTime` after.
  readonly unheld: ReadonlyMap<EntityKey, number>;
  // Sent heads of forgotten identities, by their call: each holds its record queues until its
  // answer lands.
  readonly settling: ReadonlyMap<CallId, { readonly id: LaneId; readonly lane: Lane }>;
  // The answers a repair runs on, at most `repairSlots`, by their first page's entry, and those
  // waiting for a slot, in order.
  readonly repairing: ReadonlyMap<string, RepairRun>;
  readonly repairWaiting: ReadonlyArray<string>;
  readonly rev: number;
};

/**
 * One answer's running repair (`RepairChainTable`): the page entry asked now, which page of how
 * many it is, and whether a change landed that restarts it from the first page.
 */
export type RepairRun = {
  readonly asking: string;
  readonly page: number;
  readonly pages: number;
  readonly restart: boolean;
};

/**
 * A released head's claims, kept in memory while its records' forced repairs run, so its
 * prediction shows until a repair says what the server holds; never saved.
 */
export type KeptClaim = {
  readonly attempt: AttemptId;
  readonly machine: string;
  readonly operation: string;
  readonly input: Values;
  readonly seq: number;
  readonly claims: ReadonlyArray<Claim>;
};

/**
 * A read the store asked itself: a forced repair's lookup, with the read it asks, its input, the
 * records it asks for and the position it was asked at.
 */
export type StoreCall = {
  readonly contract: string;
  readonly input: Values;
  readonly records: ReadonlyArray<EntityKey>;
  readonly asked: number;
  // Whether the answer is a repair's, which repairs nothing more (I10): set when it is asked.
  readonly repair: boolean;
  // A paged answer's rebuild: the entry of the page asked, which takes its data.
  readonly page: Option.Option<string>;
};

/**
 * An empty entity store.
 */
// RETURN_TYPE: empty Maps infer no key or value type; the store's own type gives them.
export const emptyEntityStore = (): EntityStoreState => ({
  records: new Map(),
  queues: new Map(),
  marks: new Map(),
  forced: new Map(),
  calls: new Map(),
  kept: [],
  unechoed: new Map(),
  settling: new Map(),
  unheld: new Map(),
  serverRanked: new Set(),
  repairing: new Map(),
  repairWaiting: [],
  rev: 0,
});

const SavedField = Schema.Struct({
  value: Schema.Json,
  version: Schema.optionalKey(Schema.Json),
});

/**
 * A record as its saved entity record holds it: its confirmed non-key fields, or a versioned
 * tombstone.
 */
export const SavedEntity = Schema.Union([
  Schema.TaggedStruct("Held", { fields: Schema.Record(Schema.String, SavedField) }),
  Schema.TaggedStruct("Tombstone", { version: Schema.Json }),
]);

const [SavedHeld, SavedTombstone] = SavedEntity.members;

/**
 * The decoded {@link SavedEntity}.
 */
export type SavedEntity = typeof SavedEntity.Type;

/**
 * A claim as a saved head holds it.
 */
export const SavedClaim = Schema.Struct({
  kind: Schema.Literals(["Patch", "Delete"]),
  entity: Schema.String,
  keyText: Schema.String,
  fields: Schema.Array(Schema.String),
  basedOn: Schema.optionalKey(Schema.Json),
});

/**
 * The decoded {@link SavedClaim}.
 */
export type SavedClaim = typeof SavedClaim.Type;

/**
 * The format an entity record's envelope carries.
 */
export const ENTITY_FORMAT = 9;

/**
 * A saved entity record's envelope: the one Shape its writer encodes and the boot decodes.
 */
export const EntityEnvelope = Schema.Struct({
  body: SavedEntity,
  format: Schema.Literal(ENTITY_FORMAT),
});

// FLOW_STATE_ALLOW_UNKNOWN: a field value or version, encoded by its field's JSON codec.
const encodeField = (meta: EntityMeta, field: string, value: unknown) =>
  Option.flatMap(Option.fromUndefinedOr(meta.json[field]), (codec) =>
    Option.filter(
      Result.getSuccess(Schema.encodeUnknownResult(codec)(value)),
      Schema.is(Schema.Json),
    ),
  );

/**
 * The text a record is saved as: its non-key fields with their versions, or a versioned
 * tombstone; none for an unversioned tombstone, which is never saved, or a field with no JSON form.
 */
export const savedEntityText = (meta: EntityMeta, record: EntityRecord) =>
  EntityRecord.$match(record, {
    Present: ({ fields }) => {
      const keys = new Set(meta.primaryKey);
      const out: Record<string, typeof SavedField.Type> = {};

      for (const [name, field] of fields) {
        if (keys.has(name) || field.value === undefined) continue;

        const value = encodeField(meta, name, field.value);

        if (Option.isNone(value)) return Option.none<string>();

        const version = Option.flatMap(
          Option.flatMap(field.version, () => meta.version),
          (v) => Option.flatMap(field.version, (ver) => encodeField(meta, v, ver)),
        );

        out[name] = Option.match(version, {
          onNone: () => ({ value: value.value }),
          onSome: (ver) => ({ value: value.value, version: ver }),
        });
      }

      return Result.getSuccess(
        Result.flatMap(
          Schema.encodeUnknownResult(EntityEnvelope)({
            body: SavedHeld.make({ fields: out }),
            format: ENTITY_FORMAT,
          }),
          encodeCanonical,
        ),
      );
    },
    Tombstone: ({ version }) =>
      Option.flatMap(
        Option.flatMap(version, (ver) =>
          Option.flatMap(meta.version, (v) => encodeField(meta, v, ver)),
        ),
        (json) =>
          Result.getSuccess(
            Result.flatMap(
              Schema.encodeUnknownResult(EntityEnvelope)({
                body: SavedTombstone.make({ version: json }),
                format: ENTITY_FORMAT,
              }),
              encodeCanonical,
            ),
          ),
      ),
  });

/**
 * A saved entity record's body read back: none when its text or envelope does not decode.
 */
export const savedEntityOf = (text: string) =>
  Result.getSuccess(
    Result.flatMap(decodeCanonical(text), (json) =>
      Result.map(Schema.decodeUnknownResult(EntityEnvelope)(json), (e) => e.body),
    ),
  );

/**
 * A saved field value read back by its field's JSON codec: none when it does not decode.
 */
export const decodeField = (meta: EntityMeta, field: string, json: unknown) =>
  Option.flatMap(Option.fromUndefinedOr(meta.json[field]), (codec) =>
    Result.getSuccess(Schema.decodeUnknownResult(codec)(json)),
  );

/**
 * A claim as its saved head holds it: its base saved when it is a JSON number, string or boolean.
 */
export const savedClaimOf = (claim: Claim) => {
  const basedOn = Option.filter(
    claim.basedOn,
    (b): b is number | string | boolean =>
      Predicate.isNumber(b) || Predicate.isString(b) || Predicate.isBoolean(b),
  );

  return {
    kind: claim.kind,
    entity: claim.entity,
    keyText: claim.keyText,
    fields: claim.fields,
    ...Option.match(basedOn, { onNone: () => ({}), onSome: (b) => ({ basedOn: b }) }),
  };
};

/**
 * A saved claim read back as a head's claim.
 */
export const claimOfSaved = (saved: SavedClaim) => ({
  entity: saved.entity,
  keyText: saved.keyText,
  kind: saved.kind,
  fields: saved.fields,
  basedOn: Option.fromUndefinedOr(saved.basedOn),
  uncomputed: [],
  staleBase: false,
});
