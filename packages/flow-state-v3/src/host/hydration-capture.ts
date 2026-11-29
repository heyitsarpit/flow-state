import { Option, Result, Schema } from "effect";
import { encodeCanonical } from "../core/codec.ts";
import { type Compiled, Operation } from "../core/compiled.ts";
import { LOCAL_PREFIX } from "../core/identity.ts";
import { positionKey } from "../core/persist.ts";
import { graphIn, recordIn } from "../core/record-of.ts";
import { encodePositionWithReport } from "../core/record.ts";
import { entryRecordKey } from "../core/record-key.ts";
import { pick } from "../core/tx.ts";
import {
  type ActorId,
  type ActorRecord,
  actorKey,
  byStart,
  type Incarnation,
  type World,
} from "../core/world.ts";
import { appDigest } from "./hydration-envelope.ts";
import { Request } from "../core/entry-view.ts";
import { holdsSensitive, propertiesOf } from "./sensitive.ts";
import type { App } from "./setup.ts";

type Machines = ReadonlyMap<string, Compiled>;

const isLocal = (actor: ActorId) => actor.name.startsWith(LOCAL_PREFIX);

// Whether a machine's transferred parts hold a sensitive value: its memory (its name's input
// among it) or a schedule's key.
const sensitiveMachine = (compiled: Compiled) =>
  holdsSensitive(compiled.memory.ast) ||
  [...compiled.schedules.values()].some((s) =>
    Option.exists(s.key, (key) => holdsSensitive(key.ast)),
  );

// The live shared actors a capture leaves out: each whose own parts are sensitive, and each that
// reads an omitted one as context, transitively.
const omittedActors = (live: ReadonlyArray<Incarnation>, machines: Machines) => {
  const omitted = new Set(
    live
      .filter((i) =>
        Option.exists(Option.fromUndefinedOr(machines.get(i.actor.machine)), sensitiveMachine),
      )
      .map((i) => actorKey(i.actor)),
  );

  for (let grew = true; grew;) {
    grew = false;

    for (const incarnation of live)
      if (
        !omitted.has(actorKey(incarnation.actor)) &&
        [...incarnation.bound.values()].some((provider) => omitted.has(actorKey(provider)))
      ) {
        omitted.add(actorKey(incarnation.actor));
        grew = true;
      }
  }

  return omitted;
};

// A record with each stream part its Schema marks sensitive left out: a latest value under a
// sensitive output, a position under a sensitive position field.
// RETURN_TYPE: the record's own type, so its bookmark maps keep their leaf type.
const withoutSensitiveStreams = (compiled: Compiled, record: ActorRecord): ActorRecord => ({
  ...record,
  bookmarks: new Map(
    [...record.bookmarks].map(([operation, leaves]) => {
      const op = compiled.operations.get(operation);

      if (op === undefined || !Operation.$is("Stream")(op)) return [operation, leaves] as const;

      const output = holdsSensitive(op.outputJson.ast);

      const position = Option.exists(op.position, (field) =>
        Option.exists(
          Option.fromUndefinedOr(propertiesOf(op.outputJson.ast).get(field)),
          holdsSensitive,
        ),
      );

      return [
        operation,
        new Map(
          [...leaves].map(([key, leaf]) => [
            key,
            {
              ...leaf,
              last: output ? Option.none() : leaf.last,
              at: output || position ? Option.none() : leaf.at,
            },
          ]),
        ),
      ] as const;
    }),
  ),
});

// Every read still asked, a commit still out and the queued events: what settling waits for.
const workOf = (world: World) => ({
  reads: [...world.entries.values()].filter((e) => Request.$is("Running")(e.request)),
  commits: [...world.lanes.values()],
  queued: [...world.mail.values()].reduce((sum, mail) => sum + mail.length, 0),
});

/**
 * Whether a World holds no work capture waits for: no queued event, no read asked and no commit
 * out. Streams and schedules never hold it.
 */
export const isSettled = (world: World) => {
  const work = workOf(world);

  return work.reads.length === 0 && work.commits.length === 0 && work.queued === 0;
};

/**
 * One synchronous read of a World as a payload: each shared actor's position and the resource data
 * placements read, with their ages; what was missing or in flight; and every value left out.
 */
export const captureOf = (
  world: World,
  machines: Machines,
  app: App,
  scope: string,
  token: string,
  capturedAt: number,
) => {
  const omitted: Array<{ readonly place: string; readonly reason: string }> = [];
  const live = [...world.incarnations.values()].filter((i) => !isLocal(i.actor)).toSorted(byStart);
  const hidden = omittedActors(live, machines);

  for (const incarnation of live)
    if (hidden.has(actorKey(incarnation.actor)))
      omitted.push({ place: incarnation.actor.machine, reason: "Sensitive" });

  const actors = live.flatMap((incarnation) => {
    const compiled = machines.get(incarnation.actor.machine);

    if (compiled === undefined || hidden.has(actorKey(incarnation.actor))) return [];

    const record = withoutSensitiveStreams(
      compiled,
      recordIn(machines, incarnation, graphIn(world, incarnation)),
    );

    const key = positionKey(incarnation.actor);

    return Result.match(encodePositionWithReport(machines, compiled, record), {
      onFailure: (reason) => {
        omitted.push({ place: key, reason: `UnencodableValue: ${reason}` });

        return [];
      },
      onSuccess: ({ text, omittedBookmarks }) => {
        for (const path of omittedBookmarks)
          omitted.push({ place: `${key} ${path}`, reason: "UnencodableValue" });

        return [[key, text] as const];
      },
    });
  });

  const entries = [...world.entries].flatMap(([entryKey, entry]) => {
    const op = machines.get(entry.read.machine)?.operations.get(entry.read.operation);
    const held = (world.holders.get(entryKey)?.size ?? 0) > 0;

    if (op === undefined || !Operation.$is("Read")(op) || !held || Option.isNone(entry.data))
      return [];

    const data = entry.data.value;

    if (holdsSensitive(op.key.ast)) {
      omitted.push({ place: entry.contract, reason: "Sensitive" });

      return [];
    }

    const keyText = op.walk.keyText(pick(entry.key, op.keyFields));

    const text = Option.flatMap(op.outputJson, (output) =>
      holdsSensitive(output.ast)
        ? Option.none()
        : Result.getSuccess(
            Result.flatMap(Schema.encodeUnknownResult(output)(data.value), encodeCanonical),
          ),
    );

    if (Option.isNone(keyText) || Option.isNone(text)) {
      omitted.push({
        place: entry.contract,
        reason: Option.exists(op.outputJson, (output) => holdsSensitive(output.ast))
          ? "Sensitive"
          : "UnencodableValue",
      });

      return [];
    }

    return [
      [
        entryRecordKey(entry.contract, keyText.value),
        { text: text.value, age: Math.max(0, capturedAt - data.at) },
      ] as const,
    ];
  });

  const work = workOf(world);

  return {
    app: app.id,
    digest: appDigest(app),
    scope,
    token,
    capturedAt,
    pieces: {
      actors: Object.fromEntries(actors),
      entries: Object.fromEntries(entries),
      inFlight: work.commits
        .filter((lane) => !hidden.has(actorKey(lane.actor)))
        .map((lane) => ({
          record: positionKey(lane.actor),
          reason: `${lane.operation} in ${world.incarnations.get(actorKey(lane.actor))?.state ?? "its saved state"}`,
        })),
      unsettled: work.reads.filter((e) => Option.isNone(e.data)).map((e) => e.contract),
      dropped: work.queued,
    },
    omitted,
  };
};
