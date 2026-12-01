// @effect-diagnostics unstableApiUsage:off -- discovery runs inside effect/cli's environment and uses its FileSystem and Path services, which Effect marks unstable.
import { Effect, FileSystem, Option, Path, Predicate, Redacted } from "effect";
import type { DetailsOf } from "../../core/catalog.ts";
import { type FlowError, flowError } from "../../error.ts";
import { type Config, ConfigId } from "../testing/config.ts";
import { runEffect, StoryDigestKey, type Subject } from "../testing/run.ts";
import type { Step } from "../testing/steps.ts";
import { StoryId, SubjectId, switchOfStory, type Story } from "../testing/story.ts";

/**
 * A Story the config lists, with the id of the app it is listed under.
 */
export type Found = {
  readonly id: string;
  readonly app: Option.Option<string>;
  readonly steps: ReadonlyArray<Step>;
  // What the Story runs: its setup's configuration, fixtures, world and focus.
  readonly subject: Subject;
  readonly run: ReturnType<typeof runEffect>;
  // Whether the project gives a digest key: with none, digests do not repeat across runs.
  readonly keyed: boolean;
};

type Branded = Pick<Story<string>, typeof StoryId | typeof SubjectId | "id" | "steps">;

// FLOW_STATE_ALLOW_UNKNOWN: a config file's default export is whatever its module exports.
// RETURN_TYPE: a type guard states the type it narrows to.
const isConfig = (value: unknown): value is Config =>
  Predicate.hasProperty(value, ConfigId) &&
  Predicate.hasProperty(value, "apps") &&
  Array.isArray(value.apps) &&
  Predicate.hasProperty(value, "stories") &&
  Array.isArray(value.stories) &&
  Predicate.hasProperty(value, "silence") &&
  Predicate.isObject(value.silence);

// An app's Story: a machine's or a fragment's Story runs its own stand-in app, which no config
// lists, so it is no app's Story.
// FLOW_STATE_ALLOW_UNKNOWN: a Story file's exports are whatever its module exports.
// RETURN_TYPE: a type guard states the type it narrows to.
const isStory = (value: unknown): value is Branded =>
  Predicate.hasProperty(value, StoryId) &&
  Predicate.hasProperty(value, SubjectId) &&
  Predicate.hasProperty(value[SubjectId], "focus") &&
  Option.isOption(value[SubjectId].focus) &&
  Option.isNone(value[SubjectId].focus);

// FLOW_STATE_ALLOW_UNKNOWN: a module's namespace holds whatever the file exports.
type Module = Readonly<Record<string, unknown>>;

type LoadReason = DetailsOf<"ConfigLoadFailed">["reason"];

// The project's `flow.config.ts` is missing, does not load, or lists Stories it cannot have: what
// failed and the name it names, with an import cause when a module threw.
const failed = (reason: LoadReason, name = "", other: Option.Option<string> = Option.none()) =>
  flowError([
    {
      code: "ConfigLoadFailed",
      path: ["flow.config.ts"],
      details: Option.match(other, {
        onNone: () => ({ reason, name }),
        onSome: (detail) => ({ reason, name, other: detail }),
      }),
    },
  ]);

// FLOW_STATE_ALLOW_UNKNOWN: dynamic import rejects with whatever the module loader threw.
const loadCause = (error: unknown) => {
  const raw = Predicate.isError(error) ? error.message : String(error);
  const firstLine = (raw.split("\n")[0] ?? raw).trim();

  return firstLine.replaceAll(/file:\/\/[^\s'"]+\//gu, "");
};

/**
 * Whether a path is the root or below it.
 */
export const insideRoot = (path: Path.Path, root: string, file: string) => {
  const relative = path.relative(root, file);

  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/**
 * Imports one of the project's modules: its namespace, or ConfigLoadFailed naming `what`.
 */
export const load = Effect.fn("load")(function* (file: string, what: string) {
  const path = yield* Path.Path;

  const url = yield* Effect.mapError(path.toFileUrl(file), (error) =>
    failed("NotLoaded", what, Option.some(loadCause(error))),
  );

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: loading a project's own module is a dynamic import, a Promise.
  return yield* Effect.tryPromise<Module, FlowError>({
    try: () => import(url.href),
    catch: (error) => failed("NotLoaded", what, Option.some(loadCause(error))),
  });
});

const matches = Effect.fn("matches")(function* (root: string, pattern: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;

  const files = yield* Effect.mapError(fs.glob(pattern, { root }), (_error) =>
    failed("GlobUnreadable", pattern),
  );

  if (files.length === 0) return yield* failed("GlobEmpty", pattern);

  // Where a path really is, its links followed: a link inside the root may lead out of it. One
  // that cannot be followed is named with the glob being matched.
  const real = (file: string) =>
    Effect.mapError(fs.realPath(path.resolve(root, file)), (_error) =>
      failed("GlobUnreadable", file, Option.some(pattern)),
    );

  const top = yield* real(root);

  const reals = yield* Effect.forEach(
    files,
    (file) => Effect.map(real(file), (at) => ({ file, at })),
    { concurrency: 1 },
  );

  const escaping = reals.find(({ at }) => !insideRoot(path, top, at));

  if (escaping !== undefined) return yield* failed("OutsideRoot", escaping.file);

  return files.toSorted().map((file) => path.resolve(root, file));
});

const exported = Effect.fn("exported")(function* (file: string) {
  const module = yield* load(file, file);

  return Object.values(module).filter(isStory);
});

const storiesIn = Effect.fn("storiesIn")(function* (
  root: string,
  patterns: ReadonlyArray<string>,
  app: Option.Option<string>,
  digestKey: Option.Option<Redacted.Redacted<Uint8Array>>,
) {
  const files = (yield* Effect.forEach(patterns, (pattern) => matches(root, pattern), {
    concurrency: 1,
  })).flat();

  const stories = [...new Set((yield* Effect.forEach(files, exported, { concurrency: 1 })).flat())];
  const foreign = stories.find((story) => Option.exists(app, (id) => story[StoryId] !== id));

  if (foreign !== undefined) return yield* failed("ForeignStory", foreign.id);

  return stories.map((story) => {
    const run = runEffect(
      story[SubjectId],
      story.id,
      story.steps,
      Option.none(),
      switchOfStory(story),
    );

    return {
      id: story.id,
      app,
      steps: story.steps,
      subject: story[SubjectId],
      run: Option.match(digestKey, {
        onNone: () => run,
        onSome: (key) => Effect.provideService(run, StoryDigestKey, Redacted.value(key)),
      }),
      keyed: Option.isSome(digestKey),
    };
  });
});

/**
 * Reads `flow.config.ts` at a project root, which must hold a `package.json`: its default export,
 * when `defineConfig` made it.
 */
export const configAt = Effect.fn("configAt")(function* (root: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;

  const marked = yield* Effect.catch(fs.exists(path.join(root, "package.json")), (_error) =>
    Effect.succeed(false),
  );

  if (!marked) return yield* failed("Missing", "package.json");

  const loaded = yield* load(path.join(root, "flow.config.ts"), "flow.config.ts");
  const config = loaded["default"];

  if (!isConfig(config)) return yield* failed("NotAConfig");

  return config;
});

/**
 * Builds an `InvalidUsage` error for an `--app` id not declared in `flow.config.ts`.
 */
export const unknownApp = (id: string) =>
  flowError([
    { code: "InvalidUsage", path: ["app", id], details: { reason: "Arguments", name: id } },
  ]);

/**
 * Reads `flow.config.ts` at a project root and returns every Story it lists, in config order:
 * each app's files, then the files of Stories with no app; within a glob, files in path order; within
 * a file, its exports in order. When `appFilter` is given, only that app's Stories are globbed.
 */
export const discover = Effect.fn("discover")(function* (
  root: string,
  appFilter: Option.Option<string> = Option.none(),
) {
  const config = yield* configAt(root);

  if (Option.isSome(appFilter) && !config.apps.some(({ app }) => app.id === appFilter.value))
    return yield* unknownApp(appFilter.value);

  const groups = [
    ...config.apps.map(({ app, stories }) => ({ app: Option.some(app.id), stories })),
    { app: Option.none<string>(), stories: config.stories },
  ];

  const activeGroups = Option.match(appFilter, {
    onNone: () => groups,
    onSome: (id) => groups.filter(({ app }) => Option.contains(app, id)),
  });

  const found = (yield* Effect.forEach(
    activeGroups,
    ({ app, stories }) => storiesIn(root, stories, app, config.digestKey),
    { concurrency: 1 },
  )).flat();

  const twice = found.find((story, n) => found.findIndex(({ id }) => id === story.id) !== n);

  if (twice !== undefined) return yield* failed("DuplicateStory", twice.id);

  if (found.length === 0 && Option.isNone(appFilter)) return yield* failed("NoStory");

  return found;
});
