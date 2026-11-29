// @effect-diagnostics unstableApiUsage:off -- the Story commands write and read files through effect's FileSystem and Path services, which Effect marks unstable.
import { Effect, FileSystem, Option, Path, Predicate, Result } from "effect";
import { FlowError, flowError } from "../../error.ts";
import { StoryFailed } from "../testing/verdict.ts";
import { modelsAt } from "./graph.ts";
import { escaped } from "../../render.ts";
import { trace as traceTools } from "../inspect.ts";
import type { AnyServer } from "../testing/fake.ts";
import type { Cut } from "../testing/run.ts";
import {
  isStreamWord,
  type Step,
  StepData,
  type StreamWord,
  type WorldWord,
} from "../testing/steps.ts";
import { type Trace, stepText } from "../trace-record.ts";
import { type EventJson, eventsJson, tagOf } from "../trace-artifact.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { counted, footer, type Paint, railList, sectionHeader } from "../text-layout.ts";
import type { Found } from "./discover.ts";

// A refusal of the command's operands, exit 2.
const usage = (reason: "UnknownCheckpoint" | "TraceOutput", name: string, other = "") =>
  flowError([
    {
      code: "InvalidUsage",
      path: ["cli"],
      details: other === "" ? { reason, name } : { reason, name, other },
    },
  ]);

const invalidArgs = (name: string) =>
  flowError([{ code: "InvalidUsage", path: ["cli"], details: { reason: "Arguments", name } }]);

const outputFailed = flowError([{ code: "OutputFailed", path: ["cli"], details: {} }]);

/**
 * Every step of a Story with the steps its scopes and `together` hold, in order.
 */
// RETURN_TYPE: the function recurses, so its result type cannot be inferred.
const flat = (steps: ReadonlyArray<Step>): ReadonlyArray<Step> =>
  steps.flatMap((step) => ("steps" in step ? [step, ...flat(step.steps)] : [step]));

/**
 * The names of a Story's checkpoints, in step order.
 */
export const checkpointsOf = (steps: ReadonlyArray<Step>) =>
  flat(steps).flatMap((step) => (StepData.$is("checkpoint")(step) ? [step.name] : []));

// The server a world word acts on, if it names one.
const serverOf = (word: WorldWord | StreamWord) => {
  if (isStreamWord(word)) return Option.none<AnyServer>();

  return "server" in word ? Option.some(word.server) : Option.none();
};

// Each fake server a Story's world words name, in the order they first appear.
const serversOf = (found: Found) => {
  const words = [
    ...found.subject.world,
    ...flat(found.steps).flatMap((step) => (StepData.$is("world")(step) ? step.words : [])),
  ];

  return [...new Set(words.flatMap((word) => Option.toArray(serverOf(word))))];
};

// A server's endpoints and controls, each with the fields its Schemas declare.
const serverText = (server: AnyServer) => {
  const endpoints = Object.entries(server.endpoints).map(
    ([name, endpoint]) => `${name}(${Object.keys(endpoint.request).join(", ")})`,
  );

  const controls = Object.entries(server.controls).map(
    ([name, control]) => `${name}(${Object.keys(control.fields).join(", ")})`,
  );

  return [
    escaped(server.name),
    endpoints.length === 0 ? "" : `endpoints ${endpoints.join(", ")}`,
    controls.length === 0 ? "" : `controls ${controls.join(", ")}`,
  ]
    .filter((part) => part !== "")
    .join("  ");
};

// The rules a Story turns off: all, none, or each by name.
const rulesOff = (off: Found["subject"]["off"]) => {
  if (off.all) return "all";

  return off.ids.length === 0 ? "none" : off.ids.join(", ");
};

// What a Story drives: the app, one machine, or one fragment in a stand-in host.
const kindOf = (found: Found) =>
  Option.match(found.subject.focus, {
    onNone: () => "app",
    onSome: ({ slot }) => (Option.isSome(slot) ? "fragment" : "machine"),
  });

/**
 * `story describe`: a Story's plan alone, starting nothing: its subject and kind, its options,
 * every step with its index in its data form, its checkpoints and the fake servers it names.
 */
export const describeText = (found: Found, paint: Paint) => {
  const id = escaped(found.id);
  const width = String(Math.max(0, found.steps.length - 1)).length;
  const checkpoints = checkpointsOf(found.steps);
  const servers = serversOf(found);
  const { runRules, off, fixtures } = found.subject;

  const options = [
    `fixtures   ${counted(fixtures.length, "Layer")}`,
    `run rules  ${runRules.length === 0 ? "none" : runRules.map((r) => escaped(r.rule)).join(", ")}`,
    `rules off  ${rulesOff(off)}`,
  ];

  return [
    sectionHeader(
      `story ${id}`,
      `${kindOf(found)} Story of ${escaped(found.subject.config.app.id)}`,
      paint,
    ),
    "",
    paint.bold("options"),
    ...railList(options, paint),
    "",
    paint.bold("steps"),
    ...found.steps.map((step, n) => `  ${String(n).padStart(width)}  ${stepText(step)}`),
    "",
    paint.bold("checkpoints"),
    ...railList(checkpoints.length === 0 ? ["none"] : checkpoints.map(escaped), paint),
    "",
    paint.bold("fake servers"),
    ...railList(servers.length === 0 ? ["none"] : servers.map(serverText), paint),
    "",
    ...footer(
      "ok",
      `${id} · ${counted(found.steps.length, "step")} · ${counted(checkpoints.length, "checkpoint")} · ${counted(servers.length, "fake server")}`,
      paint,
    ),
  ].join("\n");
};

/**
 * The checks on a `--trace-output` destination before the run: `-` is not one, and an existing
 * entry needs `--overwrite`.
 */
export const destinationChecked = Effect.fn("destinationChecked")(function* (
  destination: Option.Option<string>,
  overwrite: boolean,
) {
  if (Option.isNone(destination)) {
    if (overwrite) return yield* usage("TraceOutput", "--overwrite needs --trace-output");

    return Option.none<string>();
  }

  if (destination.value === "-")
    return yield* usage("TraceOutput", "- is not a destination for --trace-output");

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolved = path.resolve(destination.value);
  const there = yield* Effect.orElseSucceed(fs.exists(resolved), (_error) => false);

  if (there && !overwrite)
    return yield* usage(
      "TraceOutput",
      `${destination.value} exists; pass --overwrite to replace it`,
    );

  return Option.some(resolved);
});

/**
 * Publishes a run's Trace artifact at a destination atomically: the bytes go to a temporary file
 * beside it, which is then linked in (refusing a racing creator) or, with `--overwrite`, renamed
 * over the entry (a symlink's entry, never its target). No temporary file is left.
 */
export const publishArtifact = Effect.fn("publishArtifact")(function* (
  destination: string,
  run: Trace,
  overwrite: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.flow-tmp`);
  const removed = Effect.ignore(fs.remove(temporary));

  yield* Effect.mapError(
    fs.writeFile(temporary, traceTools.export(run), { flag: "wx" }),
    (_error) => outputFailed,
  );

  const placed = overwrite
    ? fs.rename(temporary, destination)
    : Effect.andThen(fs.link(temporary, destination), removed);

  yield* Effect.mapError(
    Effect.tapError(placed, (_error) => removed),
    (_error) => outputFailed,
  );
});

/**
 * Whether a trace operand names an artifact (an existing file) rather than a Story id.
 */
export const isArtifact = Effect.fn("isArtifact")(function* (operand: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* Effect.orElseSucceed(fs.exists(path.resolve(operand)), (_error) => false);
});

/**
 * Reads an exported Trace artifact, loading no app.
 */
export const readArtifact = Effect.fn("readArtifact")(function* (operand: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const bytes = yield* Effect.mapError(
    fs.readFile(path.resolve(operand)),
    (_error) => outputFailed,
  );

  return yield* Effect.try({
    try: () => traceTools.import(bytes),
    catch: (error) => (error instanceof FlowError ? error : outputFailed),
  });
});

/**
 * What an artifact query selects: one Attempt's records, a domain entry's repairs, or an entity
 * record's sources (its key split at the first colon), or the whole timeline.
 */
export type ArtifactQuery =
  | { readonly kind: "all" }
  | { readonly kind: "attempt"; readonly attempt: string }
  | { readonly kind: "read"; readonly entry: string }
  | {
      readonly kind: "entity";
      readonly entity: string;
      readonly key: string;
      // The cut it is read at: the events up to this trace sequence; every one when none.
      readonly sequence: Option.Option<number>;
    };

// A JSON value's member, or null.
// RETURN_TYPE: JsonValue, as the member a JSON value holds.
const memberOf = (value: JsonValue, key: string): JsonValue =>
  Predicate.isObject(value) && !Array.isArray(value) && key in value ? (value[key] ?? null) : null;

// A JSON field as text: a string, or an encoded Option's value.
// RETURN_TYPE: none for a field that is no text.
const textOf = (value: JsonValue): Option.Option<string> => {
  if (Predicate.isString(value)) return Option.some(value);

  const inner = memberOf(value, "value");

  return Predicate.isString(inner) ? Option.some(inner) : Option.none();
};

// Whether an event, as JSON, belongs to a query's selection.
const selects = (query: ArtifactQuery, event: EventJson) => {
  if (query.kind === "all") return true;

  if (tagOf(event.record, "_tag") !== "Runtime") return false;

  const evidence = memberOf(event.record, "evidence");

  if (query.kind === "attempt")
    return Option.contains(textOf(memberOf(evidence, "attempt")), query.attempt);

  if (query.kind === "read")
    return Option.contains(textOf(memberOf(evidence, "operation")), query.entry);

  return (
    Option.contains(textOf(memberOf(evidence, "entity")), query.entity) &&
    Option.contains(textOf(memberOf(evidence, "key")), query.key) &&
    !Option.exists(query.sequence, (n) => event.sequence > n)
  );
};

const selectionText = (query: ArtifactQuery) => {
  if (query.kind === "all") return { what: "timeline", name: "" };

  if (query.kind === "attempt") return { what: "attempt", name: query.attempt };

  if (query.kind === "read") return { what: "read", name: query.entry };

  return { what: `entity ${query.entity} key`, name: query.key };
};

// One event of an artifact as a line: a step by its index and data form, a Runtime record by its
// evidence and actor, any other record by its kind.
const eventLine = (event: EventJson) => {
  const tag = tagOf(event.record, "_tag");

  if (tag === "Step") {
    const step = memberOf(event.record, "step");
    const actor = memberOf(step, "actor");
    const who = Option.getOrElse(textOf(memberOf(actor, "name")), () => "");
    const machine = Option.getOrElse(textOf(memberOf(actor, "machine")), () => "");

    return `step ${event.step}  ${tagOf(event.record, "step", "_tag")}${who === "" ? "" : ` ${escaped(machine)}[${escaped(who)}]`}`;
  }

  if (tag === "Runtime") {
    const evidence = memberOf(event.record, "evidence");
    const actor = memberOf(evidence, "actor");
    const who = Option.getOrElse(textOf(memberOf(actor, "name")), () => "");

    return `  ${tagOf(event.record, "evidence", "_tag")}${who === "" ? "" : ` ${escaped(who)}`}`;
  }

  return `  ${tag}`;
};

/**
 * The part of an artifact's Trace a query selects, as text lines over its events, named by its
 * selection and completeness; an unknown selector in complete evidence fails
 * InvalidArtifactOperand UnknownSelector.
 */
export const selectedTrace = (operand: string, run: Trace, query: ArtifactQuery) => {
  const events = eventsJson(run).filter((event) => selects(query, event));
  const { what, name } = selectionText(query);

  // A failed run's trace ends at its failure: a selector it lacks may lie past it.
  if (query.kind !== "all" && events.length === 0 && run.outcome !== "completed")
    return Effect.succeed({
      events,
      lines: [],
      selection: `${what} ${name}`,
      completeness: "insufficient evidence: the trace ends at its run's failure",
    });

  if (query.kind !== "all" && events.length === 0)
    return Effect.fail(
      flowError([
        {
          code: "InvalidArtifactOperand",
          path: ["trace", operand],
          details: { reason: "UnknownSelector", name, other: what },
        },
      ]),
    );

  return Effect.succeed({
    events,
    lines: events.map(eventLine),
    selection: `${what}${name === "" ? "" : ` ${name}`}`,
    completeness: run.outcome === "completed" ? "complete evidence" : "evidence up to its failure",
  });
};

/**
 * The cut a checkpoint holds, as `trace --at` prints it after the run up to it: each actor with
 * its state, the work in flight and the calls.
 */
export const cutText = (id: string, name: string, cut: Cut, paint: Paint) => {
  const { actors, lanes, owed, timers } = cut.inspection;

  const actorRows = actors.map((a) => `${escaped(String(a.actor))}  ${a.snapshot.state}`);
  const calls = cut.calls.map((c) => `${escaped(c.server)}.${escaped(c.endpoint)}  ${c.status}`);

  return [
    sectionHeader(`cut ${escaped(name)}`, `@${cut.now}ms`, paint),
    "",
    paint.bold("actors"),
    ...railList(actorRows.length === 0 ? ["none"] : actorRows, paint),
    "",
    paint.bold("work"),
    ...railList(
      [
        `lanes        ${lanes.length === 0 ? "none in flight or held" : counted(lanes.length, "lane")}`,
        `owed endings ${owed.length === 0 ? "none" : counted(owed.length, "owed ending")}`,
        `timers       ${timers.length === 0 ? "none armed" : counted(timers.length, "timer")}`,
      ],
      paint,
    ),
    "",
    paint.bold("calls"),
    ...railList(calls.length === 0 ? ["none"] : calls, paint),
    "",
    ...footer(
      "ok",
      `${escaped(id)} · cut ${escaped(name)} · ${counted(actors.length, "actor")}, ${counted(lanes.length, "lane")}, ${counted(owed.length, "owed ending")}, ${counted(timers.length, "timer")}`,
      paint,
    ),
  ].join("\n");
};

/**
 * The checkpoint an `--at` names, checked before any run: an unknown name fails InvalidUsage
 * UnknownCheckpoint, naming the Story's checkpoints; the index of its step otherwise.
 */
export const checkpointAt = (found: Found, name: string) => {
  // A checkpoint in a scope is at the index of the step that holds it.
  const index = found.steps.findIndex((s) => checkpointsOf([s]).includes(name));

  return index < 0
    ? Effect.fail(usage("UnknownCheckpoint", name, checkpointsOf(found.steps).join(", ")))
    : Effect.succeed(index);
};

/**
 * What no Story of the listed apps reaches, each item stated as reached or not.
 */
export const coverageOf = Effect.fn("coverageOf")(function* (
  root: string,
  found: ReadonlyArray<Found>,
  app: Option.Option<string>,
) {
  const models = yield* modelsAt(root, app, false);

  return yield* Effect.forEach(
    models,
    (model) =>
      Effect.gen(function* () {
        const runs = yield* Effect.forEach(
          found.filter((story) => Option.contains(story.app, model.appId)),
          (story) =>
            Effect.map(Effect.result(story.run), (outcome) =>
              Result.match(outcome, {
                onSuccess: (ran) => Option.some(ran.trace),
                onFailure: (fault) =>
                  fault instanceof StoryFailed ? Option.some(fault.run.trace) : Option.none(),
              }),
            ),
          { concurrency: 1 },
        );

        const unreached = traceTools.coverage(
          model,
          runs.flatMap((r) => Option.toArray(r)),
        );

        return { app: model.appId, unreached };
      }),
    { concurrency: 1 },
  );
});

/**
 * The coverage as text: each item not reached, by its section.
 */
export const coverageText = (
  rows: ReadonlyArray<{
    readonly app: string;
    readonly unreached: Readonly<Record<string, ReadonlyArray<string>>>;
  }>,
) =>
  rows
    .flatMap(({ app, unreached }) => {
      const items = Object.entries(unreached).flatMap(([section, places]) =>
        places.map((place) => `  not reached  ${section}  ${escaped(place)}`),
      );

      return [
        `coverage · ${escaped(app)}`,
        ...(items.length === 0 ? ["  every declaration is reached by a Story"] : items),
      ];
    })
    .join("\n");

/**
 * The query an artifact trace's flags name; --sequence goes with --entity only.
 */
// RETURN_TYPE: the ArtifactQuery union, which the branches would split.
export const queryOf = (
  attempt: Option.Option<string>,
  read: Option.Option<string>,
  entity: Option.Option<string>,
  sequence: Option.Option<string>,
): Effect.Effect<ArtifactQuery, FlowError> => {
  if (Option.isSome(sequence) && Option.isNone(entity))
    return Effect.fail(invalidArgs("--sequence is for --entity queries"));

  if ([attempt, read, entity].filter(Option.isSome).length > 1)
    return Effect.fail(invalidArgs("give one of --attempt, --read and --entity"));

  const cut = Option.map(sequence, Number);

  if (Option.exists(cut, (n) => !Number.isSafeInteger(n) || n < 0))
    return Effect.fail(invalidArgs("--sequence takes a trace sequence"));

  if (Option.isSome(attempt)) return Effect.succeed({ kind: "attempt", attempt: attempt.value });

  if (Option.isSome(read)) return Effect.succeed({ kind: "read", entry: read.value });

  if (Option.isSome(entity)) {
    const colon = entity.value.indexOf(":");

    return colon < 0
      ? Effect.fail(invalidArgs(entity.value))
      : Effect.succeed({
          kind: "entity",
          entity: entity.value.slice(0, colon),
          key: entity.value.slice(colon + 1),
          sequence: cut,
        });
  }

  return Effect.succeed({ kind: "all" });
};
