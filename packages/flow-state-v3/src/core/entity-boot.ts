import { Option, Predicate, Schema } from "effect";
import type { Values } from "./compiled.ts";
import type { EntityJudge } from "./entity-judge.ts";
import type { EntityMeta } from "./entity-meta.ts";
import {
  type ConfirmedField,
  decodeField,
  EntityRecord,
  entityKeyOf,
  isEntityRecordKey,
  type SavedEntity,
  savedEntityOf,
} from "./entity-record.ts";
import type { StoreContext } from "./entity-store-context.ts";
import { Act } from "./evidence-of.ts";
import { parseEntityKey } from "./record-key.ts";

type SavedHeld = Extract<SavedEntity, { readonly _tag: "Held" }>;

type SavedTombstone = Extract<SavedEntity, { readonly _tag: "Tombstone" }>;

// Where a saved record sits: its entity, its key's text and its key values.
type SavedAt = {
  readonly meta: EntityMeta;
  readonly keyText: string;
  readonly keyValues: Values;
};

/**
 * The boot's saved entity records, each resolved by the reference table (`EntityRefRows`) and
 * restored through the record judge, the records' one owner.
 */
export const makeEntityBoot = (ctx: StoreContext, judge: EntityJudge) => {
  const { tx, persistence, registry, metaOf } = ctx;
  const { restore } = judge;

  // A saved record the boot cannot read is removed; one with no field read is reported.
  const discard = (key: string, reported: boolean) => {
    persistence.saveEntry(key, Option.none());

    if (reported)
      tx.act(
        Act.Reported({
          code: "EntityDiscarded",
          record: Option.some(key),
          reason: "no field read",
        }),
      );
  };

  // A saved record's key read back: its entity and key values, when a domain declares the entity.
  const entityOfKey = (stored: string) =>
    Option.flatMap(parseEntityKey(stored, [...registry().entities.keys()]), ({ entity, text }) =>
      Option.flatMap(metaOf(entity), (meta) =>
        Option.map(Schema.decodeUnknownOption(meta.key)(text), (keyValues) => ({
          meta,
          keyText: text,
          keyValues,
        })),
      ),
    );

  // A saved tombstone is kept only for a versioned entity, at the version it names.
  const restoreTombstone = (key: string, at: SavedAt, saved: SavedTombstone["version"]) =>
    Option.match(
      Option.flatMap(at.meta.version, (v) => decodeField(at.meta, v, saved)),
      {
        onNone: () => discard(key, false),
        onSome: (version) =>
          restore(
            entityKeyOf(at.meta.id, at.keyText),
            at.meta,
            EntityRecord.Tombstone({
              entity: at.meta.id,
              keyText: at.keyText,
              key: at.keyValues,
              version: Option.some(version),
              position: 0,
            }),
            false,
          ),
      },
    );

  // The saved fields that decode under a declared value field; the rest are named dropped.
  const decodedFields = (meta: EntityMeta, body: SavedHeld) => {
    const fields = new Map<string, ConfirmedField>();
    const dropped: Array<string> = [];

    for (const [name, field] of Object.entries(body.fields)) {
      const value = meta.valueFields.includes(name)
        ? decodeField(meta, name, field.value)
        : Option.none();

      if (Option.isNone(value)) dropped.push(name);
      else
        fields.set(name, {
          value: value.value,
          version: Option.flatMap(Option.fromUndefinedOr(field.version), (ver) =>
            Option.flatMap(meta.version, (v) => decodeField(meta, v, ver)),
          ),
          position: 0,
          settled: -1,
          contested: Option.none(),
        });
    }

    return { fields, dropped };
  };

  // A saved held record naming a key field, or left with no field read, is removed; one that lost
  // a field is saved as it now stands.
  const restoreHeld = (key: string, at: SavedAt, body: SavedHeld) => {
    const { meta, keyText, keyValues } = at;

    const keys = new Set(meta.primaryKey);

    if (Object.keys(body.fields).some((name) => keys.has(name))) return discard(key, true);

    const { fields, dropped } = decodedFields(meta, body);

    if (dropped.length > 0)
      tx.act(
        Act.Reported({
          code: "FieldDropped",
          record: Option.some(key),
          reason: `dropped ${dropped.join(", ")}`,
        }),
      );

    if (fields.size === 0 && meta.valueFields.length > 0) return discard(key, true);

    restore(
      entityKeyOf(meta.id, keyText),
      meta,
      EntityRecord.Present({
        entity: meta.id,
        keyText,
        key: keyValues,
        fields,
        unconfirmed: new Map(),
        foreignAt: -1,
      }),
      dropped.length > 0,
    );
  };

  /**
   * The boot's saved entity records (`EntityRefRows`): a record whose key, envelope or entity is
   * not read, a tombstone of an entity with no version, or a held record naming a key field is
   * removed; a field that is not declared or does not decode is dropped alone, a version under no
   * declared name is none, and a held record left with no field is removed. A record the boot
   * changed is saved as it now stands; it starts unheld.
   */
  const installSaved = (stored: ReadonlyMap<string, string>) => {
    for (const [key, text] of stored) {
      if (!isEntityRecordKey(key)) continue;

      const at = entityOfKey(key);
      const saved = savedEntityOf(text);

      if (Option.isNone(at) || Option.isNone(saved)) discard(key, false);
      else if (Predicate.isTagged(saved.value, "Tombstone"))
        restoreTombstone(key, at.value, saved.value.version);
      else restoreHeld(key, at.value, saved.value);
    }
  };

  return { installSaved };
};
