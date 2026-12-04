import { Option, Result, Schema } from "effect";
import { intakeWithCause, readShallowFields } from "../../core/intake.ts";
import type { Wiring } from "../../core/world.ts";
import type { AnyDefinition } from "../../definition.ts";
import type { EventOf, Parts } from "../../derive.ts";
import { entry } from "../../entry.ts";
import { type Finding, invalid, refuseWithCause } from "../../error.ts";
import { scriptFault } from "../story-faults.ts";
import {
  DEFAULT_TAB,
  HydrateFrom,
  isTab,
  persistedOf,
  StepData,
  type PageTransition,
  type Step as TraceStep,
  type Tab,
} from "../trace-steps.ts";
import type { Subject } from "./run.ts";

export {
  ambiguousRead,
  AmbiguousRead,
  duplicateFixture,
  DuplicateFixture,
  type FakeErrorReason,
  fakeFault,
  type InvalidCommandReason,
  invalidCommand,
  InvalidDuration,
  invalidDuration,
  isStoryFault,
  placed,
  scriptFault,
  type StoryFault,
  StoryFakeError,
  StoryInvalidCommand,
  StoryScriptFault,
  subjectAbsent,
  SubjectAbsent,
} from "../story-faults.ts";

export {
  type At,
  type Cleanup,
  type ControlWord,
  type DeadlineMatch,
  DEFAULT_TAB,
  HydrateFrom,
  type Inflight,
  isStreamWord,
  isTab,
  type PageTransition,
  persistedOf,
  type SettledOperation,
  StepData,
  type StorageWord,
  StreamWord,
  Tab,
  type TabOpen,
  WorldWord,
} from "../trace-steps.ts";

export { type RenderOptions, renderElementOf, renderStepOf } from "./render-steps.ts";

type PropsPatch<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Props"]]?: Parts<D>["Props"][K];
};

type StepEmitOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Emits"] & string]: {
    readonly name: K;
    readonly payload: Schema.Struct<Parts<D>["Emits"][K]>["Type"];
    readonly address: string;
  };
}[keyof Parts<D>["Emits"] & string];

type FlatEvent<Ev> = Ev extends unknown ? { readonly [K in keyof Ev]: Ev[K] } : never;

type StepOfDef<D extends AnyDefinition> =
  | {
      readonly _tag: "ensure";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly context: Wiring;
    }
  | {
      readonly _tag: "create";
      readonly machine: D["id"];
      readonly input: Parts<D>["Input"];
      readonly props: PropsPatch<D>;
      readonly remade: boolean;
    }
  | {
      readonly _tag: "props";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly patch: PropsPatch<D>;
    }
  | {
      readonly _tag: "detach";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
    }
  | {
      readonly _tag: "send";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly event: FlatEvent<EventOf<D>>;
    }
  | {
      readonly _tag: "dispose";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly how: "dispose" | "forget";
    }
  | {
      readonly _tag: "emits";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly emits: ReadonlyArray<StepEmitOf<D>>;
    }
  | Extract<
      TraceStep,
      {
        readonly _tag:
          | "disposeRuntime"
          | "world"
          | "advance"
          | "advanceTo"
          | "advanceNext"
          | "together"
          | "setContext"
          | "reload"
          | "closeTab"
          | "openTab"
          | "inTab"
          | "hide"
          | "show"
          | "freeze"
          | "resume"
          | "checkpoint"
          | "render";
      }
    >;

/**
 * A step of one app's run: actor steps narrow `actor.machine`, `create`, `props`, `send`, and
 * `emits` to the app's definitions `Ds`; over an erased app it stays {@link Step}.
 */
export type StepOf<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? Ds extends AnyDefinition
    ? StepOfDef<Ds>
    : never
  : TraceStep;

const sourceSubjects = new WeakMap<HydrateFrom, Subject>();

/**
 * Builds a `HydrateFrom.Source` descriptor and retains the live Story subject in memory for run execution.
 */
export const sourceHydrateOf = (
  id: string,
  subject: Subject,
  steps: ReadonlyArray<TraceStep>,
  label: string,
) => {
  const built = HydrateFrom.Source({ id, steps, label });
  sourceSubjects.set(built, subject);

  return built;
};

/**
 * Returns the Story subject registered for a `HydrateFrom.Source` step.
 */
export const sourceSubjectOf = (source: Extract<HydrateFrom, { readonly _tag: "Source" }>) =>
  sourceSubjects.get(source) ?? scriptFault(`source ${source.id} has no subject`);

const ReloadStepSchema = Schema.Struct({
  reattach: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  inflight: Schema.optionalKey(Schema.UndefinedOr(Schema.Literals(["abort", "land"]))),
  hide: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  lostAcked: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
});

const reloadStepOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: own options read once before narrowing without cloning Tab instances.
  given: unknown,
) => {
  const read = readShallowFields(given, ["reload"]);

  if (Result.isFailure(read)) return refuseWithCause([read.failure.finding], read.failure.thrown);

  const entries = read.success;
  const rawTab = entries.get("tab");
  const validTab = rawTab === undefined || isTab(rawTab);

  const rest = Object.fromEntries(Array.from(entries.entries()).filter(([key]) => key !== "tab"));

  const parsed = intakeWithCause(ReloadStepSchema, rest, ["reload"], "configuration");

  const tabFindings: ReadonlyArray<Finding> = validTab
    ? []
    : [invalid(["reload", "tab"], "WrongKind", { about: "configuration" })];

  if (Result.isFailure(parsed)) {
    const [first, ...more] = [...tabFindings, ...parsed.failure.findings];

    return refuseWithCause(
      first !== undefined ? [first, ...more] : parsed.failure.findings,
      parsed.failure.thrown,
    );
  }

  const firstTab = tabFindings[0];

  if (firstTab !== undefined)
    return refuseWithCause([firstTab, ...tabFindings.slice(1)], Option.none());

  const safe = parsed.success.value;

  const base = {
    tab: validTab && rawTab !== undefined ? rawTab : DEFAULT_TAB,
    reattach: safe.reattach ?? true,
    inflight: safe.inflight ?? "abort",
    hide: safe.hide ?? true,
  };

  return safe.lostAcked === undefined
    ? StepData.reload(base)
    : StepData.reload({ ...base, lostAcked: safe.lostAcked });
};

/**
 * One step of a Story, as data, tagged with its step word's name.
 */
export type Step = TraceStep;

/**
 * The step words a script writes by hand, with the matchers for {@link Step}.
 *
 * **Details**
 *
 * An actor's steps (ensure, detach, send, dispose) are written with the Story's own words, which
 * take only its app's refs and each ref's own events; a hand-written actor step would name any
 * machine and any envelope.
 */
export const Step = {
  disposeRuntime: entry("Step.disposeRuntime", StepData.disposeRuntime),
  world: entry("Step.world", StepData.world),
  advance: entry("Step.advance", StepData.advance),
  reload: entry(
    "Step.reload",
    (
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Story's reload word: an omitted option takes its default
      options: Partial<Omit<Extract<TraceStep, { readonly _tag: "reload" }>, "_tag">> = {},
    ) => reloadStepOf(options),
  ),
  hide: entry(
    "Step.hide",
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain hide
    (tab: Tab = DEFAULT_TAB, transition: PageTransition = { persisted: false }) =>
      StepData.hide({ tab, persisted: persistedOf(transition) }),
  ),
  show: entry(
    "Step.show",
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain show
    (tab: Tab = DEFAULT_TAB, transition: PageTransition = { persisted: false }) =>
      StepData.show({ tab, persisted: persistedOf(transition) }),
  ),
  checkpoint: entry("Step.checkpoint", StepData.checkpoint),
  $is: entry("Step.$is", StepData.$is),
  $match: entry("Step.$match", StepData.$match),
};
