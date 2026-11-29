// @effect-diagnostics unstableApiUsage:off -- graph runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Effect, Option, Path } from "effect";
import { flowError } from "../../error.ts";
import type { Model } from "../inspect-model.ts";
import { modelOf } from "../inspect-read.ts";
import { configAt, unknownApp } from "./discover.ts";
import { writeJsonOut } from "./envelope.ts";
import { typeFacts } from "./facts.ts";
import { fenced, flowchart, stateDiagram } from "./graph-mermaid.ts";
import { appText, machineText } from "./graph-text.ts";
import { sourcesFrom } from "./locate.ts";
import { currentPaint } from "./text.ts";

type MachineModel = Model["machines"][number];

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
 * The Models of a project's apps, or of the one `--app` names: each app's structure read with the
 * type facts of the sources its config reaches, so a guard lists the deny codes they give.
 */
export const modelsAt = Effect.fn("modelsAt")(function* (
  projectRoot: string,
  app: Option.Option<string>,
) {
  const path = yield* Path.Path;
  const root = path.resolve(projectRoot);
  const config = yield* configAt(root);

  if (Option.isSome(app) && !config.apps.some((entry) => entry.app.id === app.value))
    return yield* unknownApp(app.value);

  const facts = yield* typeFacts(yield* sourcesFrom(root, path.join(root, "flow.config.ts")));

  const selected = config.apps.filter((entry) =>
    Option.match(app, { onNone: () => true, onSome: (id) => entry.app.id === id }),
  );

  return yield* Effect.forEach(
    selected,
    (entry) =>
      Effect.promise(() => modelOf(entry.app, { facts: Option.some(facts), lenient: true })),
    { concurrency: 1 },
  );
});

/**
 * The one machine an operand names among Models: refused as unknown when no app holds it, and as
 * ambiguous, naming every app, when more than one does.
 */
export const machineIn = (models: ReadonlyArray<Model>, id: string, command: string) => {
  const holders = models.filter((model) => model.machines.some((m) => m.id === id));
  const [only, ...more] = holders;

  if (only === undefined) return Effect.fail(usage(command, "UnknownMachine", id));

  if (more.length > 0)
    return Effect.fail(
      usage(command, "AmbiguousMachine", id, holders.map((model) => model.appId).join(", ")),
    );

  return Effect.succeed({
    model: only,
    machine: only.machines.find((m) => m.id === id) ?? only.machines[0],
  });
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
  const models = yield* modelsAt(options.projectRoot, options.app);

  const chosen = Option.isSome(options.machine)
    ? Option.some(yield* machineIn(models, options.machine.value, "graph"))
    : Option.none<{ readonly model: Model; readonly machine: MachineModel | undefined }>();

  const one = Option.flatMap(chosen, ({ model, machine }) =>
    machine === undefined ? Option.none() : Option.some({ model, machine }),
  );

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
