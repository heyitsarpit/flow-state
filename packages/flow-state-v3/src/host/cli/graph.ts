// @effect-diagnostics unstableApiUsage:off -- graph runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Effect, Formatter, Option, Path } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import { placedOf } from "../../core/reach.ts";
import { FlowError, flowError } from "../../error.ts";
import { type App, isLazy, machineOf } from "../setup.ts";
import type { Model } from "../inspect-model.ts";
import { modelOf } from "../inspect-read.ts";
import { configAt, unknownApp } from "./discover.ts";
import { writeJsonOut } from "./envelope.ts";
import { typeFacts } from "./facts.ts";
import { fenced, flowchart, stateDiagram } from "./graph-mermaid.ts";
import { appText } from "./graph-app-text.ts";
import { machineText } from "./graph-machine-text.ts";
import { sourcesFrom } from "./locate.ts";
import { currentPaint } from "./text.ts";

type MachineModel = Model["machines"][number];

// A Model read that died: a defect, reported as the command's.
const modelDied = flowError([
  { code: "Defect", path: ["graph"], details: { reason: "CommandDied" } },
]);

// Whether an app may hold a machine or fragment id: an entry by its id (a lazy one's declared),
// or a fragment an eager machine places.
const holds = (app: App, id: string) =>
  Object.values(app.machines).some((entry) => {
    if (isLazy(entry)) return entry.id === id;

    const compiled = compiledOption(machineOf(entry));

    return Option.exists(compiled, (c) => placedOf(c).some((p) => p.compiled.id === id));
  });

const usage = (
  command: string,
  reason: "UnknownMachine" | "AmbiguousMachine",
  name: string,
  other = "",
) =>
  flowError([
    {
      code: "InvalidUsage",
      path: [command, name],
      details: other === "" ? { reason, name } : { reason, name, other },
    },
  ]);

/**
 * The Models of a project's apps, or of the one `--app` names: each app's structure, read with the
 * type facts of the sources its config reaches when `withFacts` asks, so a guard lists the deny
 * codes they give; without them a guard lists none.
 */
export const modelsAt = Effect.fn("modelsAt")(function* (
  projectRoot: string,
  app: Option.Option<string>,
  withFacts: boolean,
  holding: Option.Option<string> = Option.none(),
) {
  const path = yield* Path.Path;
  const root = path.resolve(projectRoot);
  const config = yield* configAt(root);

  if (Option.isSome(app) && !config.apps.some((entry) => entry.app.id === app.value))
    return yield* unknownApp(app.value);

  const facts = withFacts
    ? Option.some(yield* typeFacts(yield* sourcesFrom(root, path.join(root, "flow.config.ts"))))
    : Option.none();

  const selected = config.apps.filter(
    (entry) =>
      Option.match(app, { onNone: () => true, onSome: (id) => entry.app.id === id }) &&
      Option.match(holding, { onNone: () => true, onSome: (id) => holds(entry.app, id) }),
  );

  return yield* Effect.forEach(
    selected,
    (entry) =>
      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the Model read is a Promise, since a lazy entry loads by import.
      Effect.tryPromise({
        try: () => modelOf(entry.app, { facts, lenient: true }),
        catch: (cause) => (cause instanceof FlowError ? cause : modelDied),
      }),
    { concurrency: 1 },
  );
});

/**
 * The one machine, or placed fragment definition, an operand names among Models: refused as
 * unknown when no app holds it, and as ambiguous, naming the apps, when apps hold different
 * definitions under that id.
 */
export const machineIn = (models: ReadonlyArray<Model>, id: string, command: string) => {
  const held = models.flatMap((model) =>
    [...model.machines, ...model.fragments]
      .filter((m) => m.id === id)
      .slice(0, 1)
      .map((machine) => ({ model, machine })),
  );

  const [first, ...more] = held;

  if (first === undefined) return Effect.fail(usage(command, "UnknownMachine", id));

  const same = (machine: MachineModel) =>
    Formatter.formatJson(machine) === Formatter.formatJson(first.machine);

  if (!more.every(({ machine }) => same(machine)))
    return Effect.fail(
      usage(command, "AmbiguousMachine", id, held.map(({ model }) => model.appId).join(", ")),
    );

  return Effect.succeed(first);
};

// The fragment definitions a machine places, at any depth.
const placedBy = (model: Model, machine: MachineModel) => {
  const found: Array<MachineModel> = [];
  const pending = machine.fragments.map((f) => f.id);

  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const fragment = model.fragments.find((f) => f.id === id);

    if (fragment !== undefined && !found.includes(fragment)) {
      found.push(fragment);
      pending.push(...fragment.fragments.map((f) => f.id));
    }
  }

  return model.fragments.filter((f) => found.includes(f));
};

// A Model narrowed to one machine: the fragments it places, its own operations and its sends.
// RETURN_TYPE: the Model contract a narrowed graph still decodes with.
const narrowed = (model: Model, machine: MachineModel): Model => ({
  ...model,
  machines: [machine],
  fragments: placedBy(model, machine),
  operations: model.operations.filter((o) => o.machine === machine.id),
  sends: model.sends.filter((s) => s.from === machine.id),
});

/**
 * Options for `flow graph`: the project root, an optional app, an optional machine id, and the
 * output format.
 */
export type GraphOptions = {
  readonly projectRoot: string;
  readonly app: Option.Option<string>;
  readonly machine: Option.Option<string>;
  readonly format: "text" | "json" | "mermaid";
};

/**
 * Prints the Model of a project's apps: one machine's states, handlers and wiring when a machine
 * id is given, one app's wiring under `--app`, else every app's wiring and each of its machines;
 * as text, as JSON (`{ models }`, each a Model, narrowed to the machine asked) or as Mermaid
 * (Markdown with a state diagram per machine and a flowchart per app).
 */
export const graph = Effect.fn("graph")(function* (options: GraphOptions) {
  const models = yield* modelsAt(options.projectRoot, options.app, true);

  const one = Option.isSome(options.machine)
    ? Option.some(yield* machineIn(models, options.machine.value, "graph"))
    : Option.none<{ readonly model: Model; readonly machine: MachineModel }>();

  if (options.format === "json") {
    yield* writeJsonOut("graph", "completed", {
      models: Option.match(one, {
        onNone: () => models,
        onSome: ({ model, machine }) => [narrowed(model, machine)],
      }),
    });

    return;
  }

  if (options.format === "mermaid") {
    const lines = Option.match(one, {
      onNone: () =>
        models.flatMap((model) => [
          ...fenced(`app ${model.appId}`, flowchart(model)),
          ...(Option.isSome(options.app)
            ? []
            : model.machines.flatMap((m) => fenced(m.id, stateDiagram(m)))),
        ]),
      onSome: ({ machine }) => fenced(machine.id, stateDiagram(machine)),
    });

    yield* Console.log(lines.join("\n").trimEnd());

    return;
  }

  const paint = yield* currentPaint;

  const blocks = Option.match(one, {
    onNone: () =>
      models.flatMap((model) => [
        appText(model, paint),
        ...(Option.isSome(options.app)
          ? []
          : model.machines.map((m) => machineText(model, m, paint))),
      ]),
    onSome: ({ model, machine }) => [machineText(model, machine, paint)],
  });

  yield* Console.log(blocks.map((lines) => lines.join("\n")).join("\n\n"));
});
