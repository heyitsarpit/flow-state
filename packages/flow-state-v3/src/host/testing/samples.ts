import { printValue } from "../print.ts";
import { Duration, Formatter, Option, Predicate, Schema } from "effect";
import { type ActorId, actorKey, sameActor, type Wiring } from "../../core/world.ts";
import { overridesBy } from "../wiring.ts";
import { actorIdOf, type ActorRef, machineOf } from "../runtime.ts";
import type { Compiled } from "../../core/compiled.ts";
import type { MachineStory } from "./machine-story.ts";
import type { AnyDefinition } from "../../definition.ts";
import type { EventOf } from "../../derive.ts";
import type { AnyServer } from "./fake.ts";
import type { Subject } from "./run.ts";
import {
  DEFAULT_TAB,
  HydrateFrom,
  isStreamWord,
  scriptFault,
  Step,
  StepData,
  type StepOf,
  StreamWord,
  type Tab,
  WorldWord,
} from "./steps.ts";
import { type Story, storyOf, SubjectId } from "./story.ts";
import { entry } from "../../entry.ts";
import { compiledOf } from "../../compiled-of.ts";

// An event of any of the app's definitions.
type EventIn<Ds extends AnyDefinition> = Ds extends AnyDefinition ? EventOf<Ds> : never;

/**
 * What a generated run draws its steps from: a fixture's app, the steps a person takes, its actors,
 * its fake servers and the control words that make them fail, each with the name the fixture gives
 * it, so a run prints as code to paste into the fixture.
 */
export type Samples<Ds extends AnyDefinition = AnyDefinition> = {
  readonly id: string;
  readonly story: Story<never, Ds>;
  readonly setup: string;
  readonly fixtures: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<StepOf<Ds>>;
  readonly edges: ReadonlyArray<StepOf<Ds>>;
  readonly actors: ReadonlyArray<{
    readonly name: string;
    readonly actor: ActorId;
    readonly context: Wiring;
  }>;
  readonly servers: ReadonlyArray<{ readonly name: string; readonly server: AnyServer }>;
  readonly failures: ReadonlyArray<WorldWord | StreamWord>;
  readonly landedFailures: ReadonlyArray<WorldWord | StreamWord>;
  readonly controls: ReadonlyArray<WorldWord | StreamWord>;
  readonly values: ReadonlyArray<{ readonly name: string; readonly value: EventIn<Ds> }>;
};

// A samples' Story, as samplesOf reads it: an app's, or one machine's, whose subject is a local
// actor no ref names.
type SampledStory = {
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: ReadonlyArray<Step>;
};

// The definitions a samples' Story runs.
type DefinitionsOf<S> =
  S extends Story<never, infer Ds> ? Ds : S extends MachineStory<never, infer D> ? D : never;

// The Story its steps chain to: an app Story's or a machine Story's own.
type ChainOf<S> =
  S extends MachineStory<never, infer D>
    ? MachineStory<string, D>
    : Story<string, DefinitionsOf<S>>;

type SamplesOptions<S> = {
  readonly id: string;
  readonly story: S;
  readonly names: { readonly setup: string; readonly fixtures: ReadonlyArray<string> };
  readonly actors: Readonly<Record<string, ActorRef<DefinitionsOf<S>>>>;
  readonly servers: Readonly<Record<string, { readonly "~server": AnyServer }>>;
  readonly failures: ReadonlyArray<WorldWord | StreamWord>;
  readonly landedFailures: ReadonlyArray<WorldWord | StreamWord>;
  readonly controls: ReadonlyArray<WorldWord | StreamWord>;
  readonly values: Readonly<Record<string, EventIn<DefinitionsOf<S>>>>;
  readonly steps: (story: S) => ChainOf<S>;
};

/**
 * Declares a fixture's samples for generated runs.
 *
 * **When to use**
 *
 * Once per fixture, beside its Stories, so `propertyTest`, the pair sweep and the fixture's stress
 * Story draw from what a person, the fake servers and their controls can do.
 *
 * **Details**
 *
 * `story` is the fixture's app over its fakes, with no steps, or a machine Story, whose making
 * step every generated run starts with and whose `props` steps are samples too; `names` are the names its code gives
 * that Story's setup and fixtures, and `actors` and `servers` are keyed by the names it gives them,
 * so a printed run reads as the fixture's own code; an actor is ensured with the providers its ref
 * gives, as the printed `.ensure(ref)` is. `steps` chains the steps a person takes, each one sample.
 * `edges` are derived from them: each send again with one field at an edge its event Schema
 * accepts (an empty text, zero, an empty list, `undefined`, `null` or `Option.none()`), which a
 * generated run draws at a low weight.
 * `failures` are control words after which the server's next answer is a domain failure;
 * `landedFailures` those after which it applies the write and still fails; `controls` the other
 * control words, such as a heal. `values` names events the fixture's code already holds, which a
 * printed run sends by that name when a sample sends that very value.
 *
 * **Gotchas**
 *
 * - A control word changes the server's truth; it never answers a call itself.
 */
export const samplesOf = entry(
  "samplesOf",
  // RETURN_TYPE: the exported Samples contract, by the Story's definitions.
  <S extends SampledStory>(options: SamplesOptions<S>): Samples<DefinitionsOf<S>> => {
    const own = options.story.steps;
    const subject = options.story[SubjectId];
    const steps = options.steps(options.story).steps.slice(own.length);

    const built: Samples = {
      id: options.id,
      story: storyOf(subject, options.story.id, own),
      setup: options.names.setup,
      fixtures: options.names.fixtures,
      steps,
      edges: edgesOf(
        steps,
        Object.values(subject.config.app.machines).map((m) => compiledOf(machineOf(m))),
      ),
      actors: Object.entries(options.actors).map(([name, ref]) => ({
        name,
        actor: actorIdOf(ref),
        context: overridesBy(ref, (_slot, p) => actorIdOf(p)),
      })),
      servers: Object.entries(options.servers).map(([name, server]) => ({
        name,
        server: server["~server"],
      })),
      failures: options.failures,
      landedFailures: options.landedFailures,
      controls: options.controls,
      values: Object.entries(options.values).map(([name, value]) => ({ name, value })),
    };

    // SAFETY: options are typed by DefinitionsOf<S>, so the steps, edges, and values all belong to Ds.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- erased steps narrow to DefinitionsOf<S>
    return built as Samples<DefinitionsOf<S>>;
  },
);

// The edge values a field may take, each sent where its event Schema accepts it.
const EDGES: ReadonlyArray<unknown> = ["", 0, [], undefined, null, Option.none()];

// Whether two values are the same edge: an empty list is any empty list, and None any None.
const sameEdge = (value: unknown, edge: unknown) => {
  if (Array.isArray(edge)) return Array.isArray(value) && value.length === 0;

  return Option.isOption(edge)
    ? Option.isOption(value) && Option.isNone(value)
    : Object.is(value, edge);
};

// Each send of the samples again with one field at each edge its event Schema accepts, once per
// event tag, field and edge, skipping a value the samples already send.
const edgesOf = <S extends Step>(steps: ReadonlyArray<S>, machines: ReadonlyArray<Compiled>) => {
  const events = new Map(machines.map((m) => [m.id, m.events]));
  const seen = new Set<string>();

  return steps.flatMap((step) => {
    if (!StepData.$is("send")(step)) return [];
    const declared = events.get(step.actor.machine)?.get(step.event._tag);

    if (declared === undefined) return [];
    const accepts = Schema.is(declared.payload);
    const event: Readonly<Record<string, unknown>> = step.event;

    return Object.keys(event)
      .filter((field) => field !== "_tag")
      .flatMap((field) =>
        EDGES.flatMap((edge, n) => {
          const key = `${String(event["_tag"])}.${field}.${String(n)}`;
          const variant = { ...event, [field]: edge };

          const { _tag: _, ...payload } = variant;

          if (seen.has(key) || sameEdge(event[field], edge) || !accepts(payload)) return [];
          seen.add(key);

          return [{ ...step, event: variant }];
        }),
      );
  });
};

// FLOW_STATE_ALLOW_UNKNOWN: an event or control input is any plain value of its own Schema.
const literal = (value: unknown) => printValue(value, "literal");

const serverName = (samples: Samples, server: AnyServer) =>
  samples.servers.find((s) => s.server === server)?.name ??
  scriptFault(`samples ${samples.id} name no server ${server.name}`);

const actorName = (samples: Samples, actor: ActorId) =>
  samples.actors.find((a) => sameActor(a.actor, actor))?.name ??
  scriptFault(`samples ${samples.id} name no actor ${actorKey(actor)}`);

// A machine Story's subject, the one local actor its words act on without naming it.
const localOf = (samples: Samples) =>
  Option.flatMap(samples.story[SubjectId].focus, (f) =>
    Option.isNone(f.slot) ? Option.some(f.actor) : Option.none(),
  );

// An actor step's first argument: none for a machine Story's subject, else the actor's name.
const actorArgument = (samples: Samples, actor: ActorId) =>
  Option.exists(localOf(samples), (local) => sameActor(local, actor))
    ? []
    : [actorName(samples, actor)];

const actorCall = (
  samples: Samples,
  word: string,
  actor: ActorId,
  ...rest: ReadonlyArray<string>
) => `.${word}(${[...actorArgument(samples, actor), ...rest].join(", ")})`;

const printStreamWord = (word: StreamWord) =>
  StreamWord.$match(word, {
    streamEmit: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).emit(${literal(keyText)})`,
    streamLive: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).live(${literal(keyText)})`,
    streamPing: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).ping(${literal(keyText)})`,
    streamDown: ({ streamId, keyText, summary }) =>
      summary === ""
        ? `Fake.stream(${literal(streamId)}).down(${literal(keyText)})`
        : `Fake.stream(${literal(streamId)}).down(${literal(keyText)}, ${literal(summary)})`,
    streamFail: ({ streamId, keyText, summary }) =>
      `Fake.stream(${literal(streamId)}).fail(${literal(keyText)}, ${literal(summary)})`,
    streamClose: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).close(${literal(keyText)})`,
    streamCatchUpPage: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).catchUpPage(${literal(keyText)})`,
    streamIgnoreAbort: ({ streamId, keyText }) =>
      `Fake.stream(${literal(streamId)}).ignoreAbort(${literal(keyText)})`,
  });

const printWord = (samples: Samples, word: WorldWord | StreamWord) =>
  isStreamWord(word)
    ? printStreamWord(word)
    : WorldWord.$match(word, {
        control: ({ server, control, input }) =>
          `${serverName(samples, server)}.${control}(${literal(input)})`,
        wire: ({ server, endpoint, word: kind, at, times }) => {
          const options = [
            (kind === "hold" || kind === "drop") && at === "response" ? 'at: "response"' : "",
            times > 1 ? `times: ${times}` : "",
          ].filter((o) => o !== "");

          const suffix = options.length === 0 ? "" : `{ ${options.join(", ")} }`;

          return `${serverName(samples, server)}.${endpoint}.${kind}(${suffix})`;
        },
        late: ({ server, endpoint, after }) =>
          `${serverName(samples, server)}.${endpoint}.late(${durationText(after)})`,
        cleanup: ({ server, endpoint, outcome }) =>
          `${serverName(samples, server)}.${endpoint}.cleanup(${literal(outcome)})`,
        storage: ({ word: kind, reason }) =>
          kind === "refuse" && reason !== "failed"
            ? `Fake.storage.refuse({ reason: ${literal(reason)} })`
            : `Fake.storage.${kind}()`,
        stored: ({ key, text }) => `Fake.storage.put(${literal(key)}, ${literal(text)})`,
        mutated: ({ kind }) => `Fake.storage.mutate(${literal(kind)})`,
        network: ({ word: kind }) => `Fake.network.${kind}()`,
        lockLost: ({ tab }) => `Fake.locks.lose(${tabArgument(tab)})`,
        locksAbsent: () => "Fake.locks.absent()",
      });

// A tab as printed code names it: none for the default tab, else the constant its declaration
// line binds, named as the tab is, as a fixture declares `const second = Tab("second")`.
const tabArgument = (tab: Tab) => (tab === DEFAULT_TAB ? "" : tabConstant(tab));

const tabConstant = (tab: Tab) =>
  /^[A-Za-z_$][\w$]*$/u.test(tab.name) ? tab.name : `tab_${tab.name.replace(/\W/gu, "_")}`;

const deathOptions = (
  inflight: "abort" | "land",
  hide: boolean,
  lostAcked: Option.Option<number>,
) => [
  inflight === "land" ? Option.some('inflight: "land"') : Option.none(),
  hide ? Option.none() : Option.some("hide: false"),
  Option.map(lostAcked, (n) => `lostAcked: ${n}`),
];

const durationText = (duration: Duration.Input) =>
  Formatter.formatJson(
    Predicate.isString(duration)
      ? duration
      : `${Duration.toMillis(Duration.fromInputUnsafe(duration))} millis`,
  );

// A page word's arguments: its tab, when not the default, then its options, when any.
const pageArguments = (tab: Tab, options: ReadonlyArray<Option.Option<string>>) => {
  const given = options.flatMap((o) => Option.toArray(o));

  const options_ = given.length === 0 ? [] : [`{ ${given.join(", ")} }`];

  // The default tab is not named: its options come first, as `reload(options)` takes them.
  return (tab === DEFAULT_TAB ? options_ : [tabConstant(tab), ...options_]).join(", ");
};

// RETURN_TYPE: recursive: a scope prints its own steps.
const printStep = (samples: Samples, step: Step): string =>
  StepData.$match(step, {
    ensure: ({ actor }) => `.ensure(${actorName(samples, actor)})`,
    create: ({ machine, input }) => `.create(${machine}, { input: ${literal(input)} })`,
    props: ({ patch }) => `.props(${literal(patch)})`,
    detach: ({ actor }) => `.detach(${actorName(samples, actor)})`,
    send: ({ actor, event }) =>
      actorCall(
        samples,
        "send",
        actor,
        samples.values.find((v) => v.value === event)?.name ?? literal(event),
      ),
    dispose: ({ actor, how }) =>
      `.dispose(${actorName(samples, actor)}${how === "forget" ? ', { how: "forget" }' : ""})`,
    disposeRuntime: ({ forget }) =>
      forget ? ".disposeRuntime({ forget: true })" : ".disposeRuntime()",
    world: ({ words }) => `.world(${words.map((w) => printWord(samples, w)).join(", ")})`,
    advance: ({ duration, suspended }) =>
      `.advance(${durationText(duration)}${suspended === true ? ", { suspended: true }" : ""})`,
    advanceTo: ({ to }) => `.advance({ to: ${to} })`,
    advanceNext: ({ next }) =>
      `.advance({ next: { ${[
        Option.map(next.actor, (a) => `actor: ${actorName(samples, a)}`),
        Option.map(next.schedule, (n) => `schedule: ${Formatter.formatJson(n)}`),
        Option.map(next.timer, (t) => `timer: ${Formatter.formatJson(t)}`),
        Option.map(next.tab, (t) => `tab: ${tabConstant(t)}`),
      ]
        .flatMap(Option.toArray)
        .join(", ")} } })`,
    together: ({ steps }) =>
      `.together((inputs) => inputs${steps.map((s) => printStep(samples, s)).join("")})`,
    setContext: ({ context }) => `.setContext(${literal(context)})`,
    reload: ({ tab, reattach, inflight, hide, lostAcked }) => {
      const args = pageArguments(tab, [
        reattach ? Option.none() : Option.some("reattach: false"),
        ...deathOptions(inflight, hide, Option.fromUndefinedOr(lostAcked)),
      ]);

      return `.reload(${args})`;
    },
    closeTab: ({ tab, inflight, hide, lostAcked }) =>
      `.closeTab(${pageArguments(tab, deathOptions(inflight, hide, Option.fromUndefinedOr(lostAcked)))})`,
    openTab: ({ tab, steps }) =>
      `.openTab(${tabConstant(tab)}, (t) => t${steps.map((s) => printStep(samples, s)).join("")})`,
    inTab: ({ tab, steps }) =>
      `.inTab(${tabConstant(tab)}, (t) => t${steps.map((s) => printStep(samples, s)).join("")})`,
    hide: ({ tab, persisted }) =>
      `.hide(${pageArguments(tab, [persisted ? Option.some("persisted: true") : Option.none()])})`,
    show: ({ tab, persisted }) =>
      `.show(${pageArguments(tab, [persisted ? Option.some("persisted: true") : Option.none()])})`,
    freeze: ({ tab }) => `.freeze(${tabArgument(tab)})`,
    resume: ({ tab }) => `.resume(${tabArgument(tab)})`,
    checkpoint: ({ name, settled }) => {
      const at = settled === undefined ? "" : `, { at: { settled: ${settled.operation} } }`;

      return `.checkpoint(${Formatter.formatJson(name)}${at})`;
    },
    dehydrate: ({ label, within }) =>
      `.dehydrate(${Formatter.formatJson(label)}, { within: ${literal(within)} })`,
    hydrate: ({ from }) =>
      HydrateFrom.$match(from, {
        Given: ({ payload }) => `.hydrate(${literal(payload)})`,
        Held: ({ label }) => `.hydrate(${Formatter.formatJson(label)})`,
        Source: ({ id, label }) =>
          `.hydrate(${Formatter.formatJson(id)}, ${Formatter.formatJson(label)})`,
      }),
    emits: ({ actor, emits }) =>
      actorCall(
        samples,
        "emits",
        actor,
        literal(emits.map((e) => (e.address === "" ? { name: e.name, payload: e.payload } : e))),
      ),
    render: ({ component, transition }) =>
      `.render(${component}${transition ? ", { transition: true }" : ""})`,
  });

/**
 * Prints steps as a chained `Story.app(...)` expression over a fixture's samples, to paste into the
 * fixture as ordinary Story code.
 *
 * **Gotchas**
 *
 * - A step on an actor or server the samples do not name is a script fault.
 */
export const print = entry("print", (samples: Samples, id: string, steps: ReadonlyArray<Step>) => {
  const made = Option.isSome(localOf(samples)) ? steps.find(StepData.$is("create")) : undefined;
  const runRulesExpr = samples.story[SubjectId].runRules.length === 0 ? "[]" : "runRules";

  return [
    ...tabsOf(steps).map(
      (tab) => `const ${tabConstant(tab)} = Tab(${Formatter.formatJson(tab.name)})`,
    ),
    made === undefined
      ? [
          `Story.app(${samples.setup}, { `,
          `id: ${Formatter.formatJson(id)}, `,
          `fixtures: [${samples.fixtures.join(", ")}], `,
          `runRules: ${runRulesExpr} })`,
        ].join("")
      : [
          `Story.machine(${samples.setup}, { `,
          `id: ${Formatter.formatJson(id)}, `,
          `input: ${literal(made.input)}, `,
          `props: ${literal(made.props)}, `,
          `runRules: ${runRulesExpr} })`,
        ].join(""),
    ...steps.filter((s) => s !== made).map((step) => `  ${printStep(samples, step)}`),
  ].join("\n");
});

// Every tab other than the default a run's steps open, in order.
const tabsOf = (steps: ReadonlyArray<Step>) => [
  ...new Set(steps.flatMap((s) => (StepData.$is("openTab")(s) ? [s.tab] : []))),
];

/**
 * Prints the steps of a run of several fixtures in one Runtime, each by the name its fixture gives
 * it, under a comment line that names each fixture's setup and fakes: a Story holds one setup, so a
 * mix prints as steps to read, not code to paste.
 */
export const printMix = (
  parts: ReadonlyArray<Samples>,
  mixed: Samples,
  id: string,
  steps: ReadonlyArray<Step>,
) => {
  const joined = parts.map((p) => `${p.setup} with [${p.fixtures.join(", ")}]`).join(", ");

  return [
    `// ${Formatter.formatJson(id)}: one Runtime over ${joined}`,
    ...steps.map((step) => `  ${printStep(mixed, step)}`),
  ].join("\n");
};
