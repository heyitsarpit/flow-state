import type { ScheduleAction } from "../core/evidence.ts";
import type { AnyDefinition } from "../definition.ts";
import type { Parts } from "../derive.ts";
import type { JsonValue } from "./trace-sanitize.ts";

/**
 * A JSON object with string keys and sanitized {@link JsonValue} entries.
 */
export type JsonRecord = { readonly [key: string]: JsonValue };

/**
 * One field transition in a shallow `published` memory diff.
 */
export type TraceViewDiffEntry = {
  readonly from: JsonValue;
  readonly to: JsonValue;
};

/**
 * Map of changed memory field names to their previous and next sanitized values.
 */
export type TraceViewDiff = { readonly [field: string]: TraceViewDiffEntry };

/**
 * Plain sanitized view of one executed transition part.
 */
export type TraceViewTurnPart = {
  readonly at: string;
  readonly node: string;
  readonly to: string;
  readonly address: string;
  readonly why: string;
  readonly emits: ReadonlyArray<string>;
};

/**
 * Plain sanitized view of one lane member scheduled by a turn.
 */
export type TraceViewTurnMember = {
  readonly kind: "commit" | "retry" | "cancel";
  readonly op: string;
  readonly target: "only" | "key" | "nothing";
  readonly key: JsonValue;
};

/**
 * Plain sanitized view of one instance lifecycle step during a turn.
 */
export type TraceViewInstanceStep = {
  readonly kind: "start" | "end" | "freeze" | "thaw";
  readonly address: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
  readonly reason: string | null;
};

type IsTrue<B extends boolean> = [B] extends [true] ? true : false;

type IsFalse<B extends boolean> = [B] extends [false] ? true : false;

type IsConcreteDefs<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? true
  : false;

/**
 * Narrowed actor leaf state name union when definitions `Ds` are concrete, or `string` when erased.
 */
export type StateName<Ds extends AnyDefinition> =
  IsConcreteDefs<Ds> extends true
    ? Ds extends AnyDefinition
      ? Parts<Ds>["Leaves"]
      : never
    : string;

type EmptyFields = Record<never, never>;

type PublishedMemoryField<Full extends boolean, All extends boolean> =
  IsTrue<Full> extends true
    ? { readonly memory: JsonRecord }
    : IsTrue<All> extends true
      ? { readonly memory: JsonRecord }
      : IsFalse<Full> extends true
        ? IsFalse<All> extends true
          ? EmptyFields
          : {
              // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- included only when full or all is enabled dynamically
              readonly memory?: JsonRecord;
            }
        : {
            // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- included only when full or all is enabled dynamically
            readonly memory?: JsonRecord;
          };

// oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits string | null when present under all
type AttemptIdValue<All extends boolean, Value extends string | null> =
  IsTrue<All> extends true
    ? { readonly attemptId: Value }
    : IsFalse<All> extends true
      ? EmptyFields
      : {
          // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- raw attemptId is emitted only when all is enabled dynamically
          readonly attemptId?: Value;
        };

/**
 * Plain sanitized view of the operation ending linked to an `issue` event.
 */
export type TraceViewIssueEnding<All extends boolean = false> = {
  readonly op: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
  readonly attempt: string | null;
  readonly actor: string;
} & AttemptIdValue<
  All,
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
  string | null
>;

/**
 * Shared coordinates attached to every flattened trace event.
 */
export type TraceViewEventBase = {
  readonly seq: number;
  readonly step: number;
  readonly now: number;
  readonly tab: string;
};

/**
 * One flattened, plain-JS event in a trace projection.
 */
export type TraceViewEvent<
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
> = TraceViewEventBase &
  (
    | { readonly kind: "step"; readonly action: string; readonly label: string }
    | {
        readonly kind: "request";
        readonly server: string;
        readonly endpoint: string;
        readonly status: string;
        readonly input: JsonValue;
      }
    | {
        readonly kind: "write";
        readonly purpose: string;
        readonly status: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly reason: string | null;
        readonly acknowledges: ReadonlyArray<string>;
        readonly keys: ReadonlyArray<string>;
        readonly removes: ReadonlyArray<string>;
      }
    | {
        readonly kind: "task";
        readonly owner: string;
        readonly task: number;
        readonly key: string;
        readonly phase: string;
        readonly failed: boolean;
      }
    | {
        readonly kind: "report";
        readonly owner: string;
        readonly heardBy: string;
        readonly causes: number;
      }
    | {
        readonly kind: "turn";
        readonly actor: string;
        readonly event: string;
        readonly from: string;
        readonly to: string;
        readonly parts: ReadonlyArray<TraceViewTurnPart>;
        readonly members: ReadonlyArray<TraceViewTurnMember>;
        readonly steps: ReadonlyArray<TraceViewInstanceStep>;
        readonly skipped: ReadonlyArray<string>;
      }
    | ({
        readonly kind: "published";
        readonly actor: string;
        readonly state: StateName<Ds>;
        readonly why: string;
        readonly diff: TraceViewDiff;
      } & PublishedMemoryField<Full, All>)
    | ({
        readonly kind: "minted";
        readonly actor: string;
        readonly op: string;
        readonly attempt: string;
        readonly key: JsonValue;
      } & AttemptIdValue<All, string>)
    | ({
        readonly kind: "sent";
        readonly op: string;
        readonly attempt: string;
      } & AttemptIdValue<All, string>)
    | ({
        readonly kind: "ended";
        readonly actor: string;
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
        readonly channel: string;
        readonly reason: string;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | ({
        readonly kind: "delivered";
        readonly actor: string;
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
        readonly event: string;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | ({
        readonly kind: "parked";
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | ({
        readonly kind: "unparked";
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | ({
        readonly kind: "recorded";
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
        readonly why: string;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | { readonly kind: "unhandled"; readonly actor: string; readonly event: string }
    | { readonly kind: "invalidInput"; readonly actor: string; readonly op: string }
    | { readonly kind: "refetchDropped"; readonly actor: string; readonly op: string }
    | { readonly kind: "invalidUpdate"; readonly actor: string; readonly op: string }
    | {
        readonly kind: "invalidKey";
        readonly actor: string;
        readonly op: string;
        readonly contract: string;
        readonly field: string;
      }
    | {
        readonly kind: "sendTargetAbsent";
        readonly actor: string;
        readonly event: string;
        readonly reason: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly sender: string | null;
      }
    | {
        readonly kind: "denied";
        readonly actor: string;
        readonly event: string;
        readonly reasons: ReadonlyArray<string>;
      }
    | {
        readonly kind: "schedule";
        readonly actor: string;
        readonly schedule: string;
        readonly address: string;
        readonly action: ScheduleAction;
        readonly key: JsonValue;
        readonly reasons: ReadonlyArray<string>;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly dueAt: number | null;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly left: number | null;
      }
    | ({
        readonly kind: "lane";
        readonly laneKind: string;
        readonly op: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly attempt: string | null;
      } & AttemptIdValue<
        All,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        string | null
      >)
    | {
        readonly kind: "reported";
        readonly code: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly record: string | null;
        readonly reason: string;
      }
    | {
        readonly kind: "issue";
        readonly code: string;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly slot: string | null;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly ending: TraceViewIssueEnding<All> | null;
      }
    | { readonly kind: "incarnated"; readonly actor: string }
    | { readonly kind: "finished"; readonly actor: string }
    | { readonly kind: "runtimeDisposed" }
    | {
        readonly kind: "holdForgotten";
        readonly actor: string;
        readonly op: string;
        readonly record: string;
      }
    | {
        readonly kind: "slowWork";
        readonly work: string;
        readonly input: string;
        readonly ms: number;
        readonly budgetMs: number;
      }
    | {
        readonly kind: "turnStorm";
        readonly actor: string;
        readonly op: string;
        readonly failures: number;
      }
    | {
        readonly kind: "endedWithWork";
        readonly actor: string;
        readonly work: "read" | "stream";
        readonly op: string;
      }
    | {
        readonly kind: "listRepair";
        readonly actor: string;
        readonly address: string;
        readonly keys: ReadonlyArray<string>;
      }
    | {
        readonly kind: "exited";
        readonly actor: string;
        readonly address: string;
        readonly fragment: string;
        readonly exit: string;
      }
    | {
        readonly kind: "called";
        readonly actor: string;
        readonly address: string;
        readonly fragment: string;
        readonly callback: string;
      }
    | {
        readonly kind: "propsChanged";
        readonly actor: string;
        readonly props: JsonRecord;
      }
    | {
        readonly kind: "emitted";
        readonly actor: string;
        readonly address: string;
        readonly name: string;
        readonly payload: JsonValue;
      }
    | {
        readonly kind: "heard";
        readonly actor: string;
        readonly address: string;
        readonly name: string;
        readonly payload: JsonValue;
        readonly handler: number;
        readonly turn: number;
        readonly commit: number;
      }
    | {
        readonly kind: "commit";
        readonly version: number;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- plain-JS JSON protocol emits null rather than Option.none
        readonly frame: number | null;
        readonly cause: number;
        readonly nowReads: ReadonlyArray<number>;
      }
    | {
        readonly kind: "selectorThrow";
        readonly actor: string;
        readonly selector: number;
        readonly snapshot: number;
        readonly cached: boolean;
      }
    | {
        readonly kind: "discardedOnRelease";
        readonly actor: string;
        readonly op: string;
        readonly count: number;
      }
    | {
        readonly kind: "deliveryDenied";
        readonly actor: string;
        readonly op: string;
        readonly event: string;
      }
    | {
        readonly kind: "streamDown";
        readonly actor: string;
        readonly op: string;
        readonly reason: string;
      }
    | {
        readonly kind: "streamFlagged";
        readonly flag: string;
        readonly op: string;
        readonly key: string;
      }
    | {
        readonly kind: "entity";
        readonly code: string;
        readonly detail: string;
      }
  );
