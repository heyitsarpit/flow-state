import { Option, Predicate, Result } from "effect";
import { parseCanonical } from "./codec.ts";
import type { ReportCode } from "./evidence.ts";
import { stampOf } from "./stamp.ts";
import { Fate, type Unread } from "./fate.ts";
import type { Compiled, Values } from "./compiled.ts";
import { resolvePosition } from "./admit-position.ts";
import { type Owing, resolveWork } from "./admit-work.ts";
import { actorNamed } from "./record-names.ts";
import { keyText, parseKey, RecordKey } from "./record-key.ts";
import { encodePosition } from "./record.ts";
import { type Group, structure } from "./record-structure.ts";
import {
  type ActorId,
  type ActorRecord,
  actorKey,
  byCodeUnits,
  type Carried,
  type Lane,
  type LaneId,
  Mark,
  Place,
} from "./world.ts";

export type { RestoredRow } from "./admit-work.ts";

/**
 * A record the boot judged, as a report names it.
 */
export type RecordReport = {
  readonly code: ReportCode;
  readonly record: string;
  readonly reason: string;
};

/**
 * What a boot admits from the store, to install: the positions it restores, the lanes and rows its
 * identities' work records owe in delivery order, the parts it carries unread, the legacy keys the
 * next work write removes, the records it kept or reset unread, its reports, the keys to rewrite,
 * and the identities owed an ending whose position is restored.
 */
export type Admitted = {
  readonly records: ReadonlyArray<ActorRecord>;
  readonly lanes: ReadonlyArray<readonly [LaneId, Lane]>;
  readonly rows: ReadonlyArray<Owing>;
  readonly carried: ReadonlyMap<string, Carried>;
  readonly legacy: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly kept: ReadonlyMap<string, Unread>;
  readonly reports: ReadonlyArray<RecordReport>;
  readonly dirty: ReadonlyArray<readonly [string, Mark]>;
  readonly owing: ReadonlyArray<ActorId>;
};

const listed = (parts: ReadonlyArray<string>) =>
  parts.length <= 3
    ? parts.join(", ")
    : `${parts.slice(0, 3).join(", ")} and ${parts.length - 3} more`;

const placeText = (place: Place) =>
  Place.$match(place, {
    Subject: ({ subject }) => `subject ${subject}`,
    Contract: ({ contract }) => `lanes of ${contract}`,
    Lane: ({ contract, keyText: k }) => `lane ${contract} ${k}`,
    Displaced: ({ contract, keyText: k }) => `a displaced Attempt of ${contract} ${k}`,
    Row: ({ after }) => `row after ${after}`,
  });

const fateReason = (q: Fate) =>
  Fate.$match(q, {
    Reset: ({ why, detail }) => `reset (${why}): ${detail}`,
    Kept: ({ why, detail }) => `kept (${why}): ${detail}`,
    Dormant: ({ detail }) => `dormant: ${detail}`,
  });

// The stamp a stored text's envelope carries, if it parses as an object with one.
const stampOfText = (text: string) =>
  Option.flatMap(Result.getSuccess(parseCanonical(text)), (json) =>
    Predicate.isObject(json) && !Array.isArray(json) && Predicate.isString(json["shape"])
      ? Option.some(json["shape"])
      : Option.none(),
  );

// Whether the definition that wrote a key is not this build's, by its stamp.
const otherStamp = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  key: string,
) => {
  const compiled = Option.flatMap(parseKey(key), (k) =>
    Option.fromUndefinedOr(machines.get(k.owner.machine)),
  );

  const stamp = Option.flatMap(Option.fromUndefinedOr(stored.get(key)), stampOfText);

  return Option.isSome(compiled) && Option.isSome(stamp) && stamp.value !== stampOf(compiled.value);
};

// A record that failed to read is reported RecordShapeChanged when the definition that wrote it is
// not this build's, by its stamp, and RecordUndecodable otherwise.
// RETURN_TYPE: a ReportCode, so both codes widen to the evidence's union.
const failedCode = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  key: string,
): ReportCode => (otherStamp(machines, stored, key) ? "RecordShapeChanged" : "RecordUndecodable");

// A name that does not read under another definition's stamp is an old identity's: each key is
// reported OldVersionActor, but a work key holding a lane, which is reported UnboundLane.
// RETURN_TYPE: a ReportCode, whichever stamp decides it.
const nameCode = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  holdsLane: ReadonlySet<string>,
  key: string,
): ReportCode => {
  if (!otherStamp(machines, stored, key)) return "RecordUndecodable";

  return holdsLane.has(key) ? "UnboundLane" : "OldVersionActor";
};

// Each fate's one report code: a record this build does not read by design is kept, one of a
// machine no longer persisted is not persisted, and one that failed to read is coded by its stamp.
// RETURN_TYPE: a ReportCode, whichever fate decides it.
const codeOf = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  holdsLane: ReadonlySet<string>,
  key: string,
  fate: Fate,
): ReportCode =>
  Fate.$match(fate, {
    Reset: () => failedCode(machines, stored, key),
    // RETURN_TYPE: a ReportCode, whichever why decides it.
    Kept: ({ why }): ReportCode => {
      if (why === "Newer" || why === "Orphan") return "RecordKept";

      if (why === "NotPersisted") return "RecordNotPersisted";

      if (why === "Name") return nameCode(machines, stored, holdsLane, key);

      return why === "Foreign" ? "RecordUndecodable" : failedCode(machines, stored, key);
    },
    // RETURN_TYPE: a ReportCode, as the other fates give.
    Dormant: (): ReportCode => "RecordKept",
  });

// One identity's share of the admission.
type Share = {
  readonly records: ReadonlyArray<ActorRecord>;
  readonly lanes: ReadonlyArray<readonly [LaneId, Lane]>;
  readonly rows: ReadonlyArray<Owing>;
  readonly carried: ReadonlyArray<readonly [string, Carried]>;
  readonly legacy: ReadonlyArray<readonly [string, ReadonlyArray<string>]>;
  readonly kept: ReadonlyArray<readonly [string, Fate]>;
  readonly reports: ReadonlyArray<RecordReport>;
  readonly dirty: ReadonlyArray<readonly [string, Mark]>;
  readonly owing: ReadonlyArray<ActorId>;
};

const nothing: Share = {
  records: [],
  lanes: [],
  rows: [],
  carried: [],
  legacy: [],
  kept: [],
  reports: [],
  dirty: [],
  owing: [],
};

// RETURN_TYPE: two shares joined are one Share, field by field.
const joined = (a: Share, b: Share): Share => ({
  records: [...a.records, ...b.records],
  lanes: [...a.lanes, ...b.lanes],
  rows: [...a.rows, ...b.rows],
  carried: [...a.carried, ...b.carried],
  legacy: [...a.legacy, ...b.legacy],
  kept: [...a.kept, ...b.kept],
  reports: [...a.reports, ...b.reports],
  dirty: [...a.dirty, ...b.dirty],
  owing: [...a.owing, ...b.owing],
});

type Named = { readonly actor: ActorId; readonly input: Values };

type SavedPosition = Option.Option.Value<Group["position"]>;

type SavedWork = Option.Option.Value<Group["work"]>;

// A group's position: Live, with its dropped leaves reported and its key marked when its saved form
// changes, or reset.
const positionShare = (
  machines: ReadonlyMap<string, Compiled>,
  lazy: ReadonlySet<string>,
  compiled: Compiled,
  named: Named,
  position: SavedPosition,
) =>
  Result.match(resolvePosition(machines, compiled, named.actor, named.input, position.body, lazy), {
    onFailure: (q) => ({ ...nothing, kept: [[position.key, q]] }) satisfies Share,
    onSuccess: ({ record, dropped, corruptBookmarks, missing }) => {
      // A stamp alone never makes a record dirty: the text is compared under its own stamp.
      const again = encodePosition(machines, compiled, record, position.shape);
      const same = Result.isSuccess(again) && Option.contains(position.text, again.success);

      const reported: Array<RecordReport> = [];

      if (dropped.length > 0)
        reported.push({
          code: "FieldDropped",
          record: position.key,
          reason: `dropped ${listed(dropped)}`,
        });

      if (missing.length > 0)
        reported.push({
          code: "RestoreMissingInput",
          record: position.key,
          reason: `restarted ${listed(missing)}`,
        });

      if (corruptBookmarks.length > 0)
        reported.push({
          code: "CorruptBookmark",
          record: position.key,
          reason: `reset corrupt bookmark(s): ${listed(corruptBookmarks)}`,
        });

      return {
        ...nothing,
        records: [record],
        reports: reported,
        dirty:
          dropped.length === 0 && corruptBookmarks.length === 0 && missing.length === 0 && same
            ? []
            : [[position.key, Mark.Actor({ actor: named.actor })]],
      } satisfies Share;
    },
  });

// What a group's work carries, reported by its key.
// RETURN_TYPE: a report list, so both branches give RecordReports.
// Saved claims a boot could not restore, reported once for the record.
const droppedReport = (record: string, dropped: ReadonlyArray<string>) =>
  dropped.length === 0
    ? []
    : [{ code: "FieldDropped" as const, record, reason: `dropped claims ${listed(dropped)}` }];

const carriedReport = (key: string, carried: Carried) =>
  carried.length === 0
    ? []
    : [
        {
          code: "ObligationCarried" as const,
          record: key,
          reason: `${carried.length} carried: ${listed(carried.map((c) => `${placeText(c.place)} (${c.why})`))}`,
        },
      ];

// How a group's position side read: restored, reset, or absent (none saved, or kept unread).
type PositionRead = "live" | "reset" | "absent";

// Held heads no restored actor owns, each named by its contract and key text: HoldWithoutRecord
// when the position was reset, else UnboundLane.
// RETURN_TYPE: a report list, so each branch's code widens to a ReportCode.
const heldReport = (
  compiled: Compiled,
  key: string,
  position: PositionRead,
  lanes: ReadonlyArray<readonly [LaneId, Lane]>,
): ReadonlyArray<RecordReport> => {
  if (lanes.length === 0 || position === "live") return [];

  if (position === "absent")
    return [{ code: "UnboundLane", record: key, reason: "no actor record holds it" }];

  const heads = lanes.map(([, lane]) => {
    const operation = compiled.operations.get(lane.operation);

    const text = Option.flatMap(Option.fromUndefinedOr(operation), (o) =>
      o.walk.keyText(lane.head.input),
    );

    return `${operation?.contract ?? lane.operation} ${Option.getOrElse(text, () => "")}`;
  });

  return [
    {
      code: "HoldWithoutRecord",
      record: key,
      reason: `its actor's record was reset; held: ${heads.join(", ")}`,
    },
  ];
};

// A group's work: its lanes and rows, what it carries, reported, and its key marked when its saved
// form changes; an identity whose position is restored is woken when owed.
// RETURN_TYPE: a Share, so its pairs are typed as the admission joins them.
const workShare = (
  compiled: Compiled,
  actor: ActorId,
  position: PositionRead,
  work: SavedWork,
): Share => {
  const read = resolveWork(compiled, actor, work.body, work.stepped);

  const unbound = heldReport(compiled, work.key, position, read.lanes);

  return {
    ...nothing,
    lanes: read.lanes,
    rows: read.rows,
    carried: read.carried.length === 0 ? [] : [[actorKey(actor), read.carried]],
    reports: [
      ...carriedReport(work.key, read.carried),
      ...unbound,
      ...droppedReport(work.key, read.droppedClaims),
    ],
    dirty: read.dirty || work.older ? [[work.key, Mark.Work({ actor })]] : [],
    owing: read.rows.length > 0 && position === "live" ? [actor] : [],
  };
};

// Why stage 2 reads none of a group: its machine is declared nowhere, it is declared with
// `persist: false`, or its name does not read.
const unreadWhy = (machine: Option.Option<Compiled>) => {
  if (Option.isNone(machine)) return Fate.Kept({ why: "Orphan", detail: "machine" });

  return machine.value.persist
    ? Fate.Kept({ why: "Name", detail: "name" })
    : Fate.Kept({ why: "NotPersisted", detail: "persist: false" });
};

// The machine is the first question for every key: one declared nowhere keeps its key as an
// orphan, and one declared with `persist: false` keeps it unread, whatever stage 1 made of it.
const byMachine = (machines: ReadonlyMap<string, Compiled>, key: string, fate: Fate) =>
  Option.match(parseKey(key), {
    onNone: () => fate,
    onSome: ({ owner }) => {
      const compiled = machines.get(owner.machine);

      if (compiled === undefined) return Fate.Kept({ why: "Orphan", detail: "machine" });

      return compiled.persist ? fate : Fate.Kept({ why: "NotPersisted", detail: "persist: false" });
    },
  });

// The position side's read, from its share.
// RETURN_TYPE: a PositionRead, so each branch's literal is one union.
const positionOf = (position: Share): PositionRead => {
  if (position.records.length > 0) return "live";

  return position.kept.some(([, fate]) => Fate.$is("Reset")(fate)) ? "reset" : "absent";
};

// Stage 2 for one group: its machine first, then its name, then each side through the reference
// table.
// RETURN_TYPE: a Share, so its pairs are typed as the admission joins them.
const groupShare = (
  machines: ReadonlyMap<string, Compiled>,
  lazy: ReadonlySet<string>,
  settled: ReadonlyMap<string, Fate>,
  group: Group,
): Share => {
  const compiled = machines.get(group.owner.machine);

  const named = Option.flatMap(Option.fromUndefinedOr(compiled), () =>
    actorNamed(machines, group.owner.machine, group.owner.name),
  );

  if (compiled === undefined || !compiled.persist || Option.isNone(named)) {
    const why = unreadWhy(Option.fromUndefinedOr(compiled));

    return {
      ...nothing,
      kept: group.keys.filter((key) => !settled.has(key)).map((key) => [key, why] as const),
    };
  }

  const actor = named.value.actor;

  const position = Option.match(group.position, {
    onNone: () => nothing,
    onSome: (p) => positionShare(machines, lazy, compiled, named.value, p),
  });

  const work = Option.match(group.work, {
    onNone: () => nothing,
    onSome: (w) => workShare(compiled, actor, positionOf(position), w),
  });

  const legacy: Share = {
    ...nothing,
    legacy: group.legacy.length > 0 ? [[actorKey(actor), group.legacy]] : [],
    dirty: group.emptied
      ? [[keyText(RecordKey.Work({ owner: group.owner })), Mark.Work({ actor })]]
      : [],
  };

  return [position, work, legacy].reduce(joined, nothing);
};

/**
 * The boot's admission of a store: every key structured (stage 1), then each group judged against
 * the machine its key names through the reference table (stage 2), with its lanes' and rows'
 * endings derived. Pure; writes nothing, calls no user code but a Schema's decode, and returns for
 * every map of strings.
 *
 * **Details**
 *
 * - A key that is not this format's, a group holding a newer format, a work side that fails stage
 *   1, a machine no longer declared, one declared with `persist: false` and a name that does not
 *   read are kept unread; a position that fails, names a state the machine lacks or holds a memory
 *   field that does not read resets.
 * - A position leaf whose name is gone or does not read is dropped and reported; a work part whose
 *   names do not read is carried byte for byte, its lane key still held, and reported.
 * - A provider a record names whose machine is in `lazy`, not loaded, is kept by its saved name.
 * - Each record's report names its key, once per boot: RecordKept for a newer group or an
 *   undeclared machine, RecordNotPersisted for a machine no longer persisted, and for a record that
 *   failed to read RecordShapeChanged when its stamp is another definition's, else
 *   RecordUndecodable.
 */
export const admit = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  lazy: ReadonlySet<string> = new Set(),
) => {
  const { groups, kept: settled } = structure(machines, stored);

  const holdsLane = new Set(
    groups.flatMap((group) =>
      Option.toArray(group.work).flatMap((w) =>
        Object.keys(w.body.lanes).length > 0 ? [w.key] : [],
      ),
    ),
  );

  const share = groups
    .map((group) => groupShare(machines, lazy, settled, group))
    .reduce(joined, nothing);

  const kept = new Map(
    [...settled, ...share.kept].map(([key, judged]) => {
      const fate = byMachine(machines, key, judged);

      return [
        key,
        { fate, code: codeOf(machines, stored, holdsLane, key, fate) } satisfies Unread,
      ] as const;
    }),
  );

  const reports = [
    ...share.reports,
    ...[...kept].map(
      ([key, { fate, code }]) =>
        ({ code, record: key, reason: fateReason(fate) }) satisfies RecordReport,
    ),
  ];

  return {
    records: share.records,
    lanes: share.lanes,
    rows: share.rows,
    carried: new Map(share.carried),
    legacy: new Map(share.legacy),
    kept,
    reports: reports.toSorted((a, b) => byCodeUnits(a.record, b.record)),
    dirty: share.dirty,
    owing: share.owing,
  } satisfies Admitted;
};

/**
 * Admits hydrated records: as {@link admit}, with every machine read as if it saved, since a
 * payload carries a shared actor's position whether or not the device keeps it.
 */
export const admitHydrated = (
  machines: ReadonlyMap<string, Compiled>,
  stored: ReadonlyMap<string, string>,
  lazy: ReadonlySet<string> = new Set(),
) =>
  admit(
    new Map(
      [...machines].map(([id, compiled]) => [
        id,
        compiled.persist ? compiled : { ...compiled, persist: true },
      ]),
    ),
    stored,
    lazy,
  );
