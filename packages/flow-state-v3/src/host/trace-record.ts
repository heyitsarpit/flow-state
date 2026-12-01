import { entityDetail } from "../core/evidence.ts";
import { Data, Duration, Option } from "effect";
import type { StorageReason } from "../core/catalog.ts";
import type { Values } from "../core/compiled.ts";
import { Evidence, type Member, MemberTarget, type Part, type Who } from "../core/evidence.ts";
import { actorKey } from "../core/world.ts";
import type { Purpose } from "./host.ts";
import { OwnerRecord } from "./owners/owners.ts";
import { printValue } from "./print.ts";
import type { Batch } from "./testing/fake-store.ts";
import type { CallEntry, CallName } from "./testing/fake.ts";
import {
  type DeadlineMatch,
  HydrateFrom,
  isStreamWord,
  type Step,
  StepData,
  StreamWord,
  type TabOpen as Tab,
  WorldWord,
} from "./testing/steps.ts";

/**
 * Internal metadata registry mapping a Story run's {@link Trace} to each machine's `Flow.private`
 * field names so boundary renderers strip private fields without altering `Trace`'s shape.
 */
const privateFieldsByTrace = new WeakMap<Trace, Readonly<Record<string, ReadonlyArray<string>>>>();

/**
 * Associates each machine's `Flow.private` field names with a {@link Trace}.
 */
export const attachPrivateFields = (
  trace: Trace,
  fields: Readonly<Record<string, ReadonlyArray<string>>>,
) => {
  privateFieldsByTrace.set(trace, fields);

  return trace;
};

/**
 * Returns the `Flow.private` field map attached to `trace`, or `{}` for synthetic traces.
 */
export const privateFieldsOf = (trace: Trace) => privateFieldsByTrace.get(trace) ?? {};

/**
 * What one trace event records: a step at its start, a call an endpoint received, a store write
 * batch, one Runtime evidence record, or an Owner's task or close report.
 *
 * **Details**
 *
 * A Request's `status` and a Write's `status` are as they stood at the run's end, so a call held
 * and never released reads held, and a dead tab's released write reads aborted.
 */
export type TraceRecord = Data.TaggedEnum<{
  Step: { index: number; step: Step };
  Request: CallName & Pick<CallEntry, "input" | "status">;
  Write: {
    purpose: Purpose;
    keys: ReadonlyArray<string>;
    removes: ReadonlyArray<string>;
    acknowledges: ReadonlyArray<string>;
    status: Batch["status"];
    reason: Option.Option<StorageReason>;
  };
  Runtime: { evidence: Evidence };
  Commit: {
    version: number;
    frame: Option.Option<number>;
    cause: number;
    nowReads: ReadonlyArray<number>;
  };
  SelectorThrow: {
    actor: Who;
    selector: number;
    snapshot: number;
    cached: boolean;
  };
  Task: OwnerFields<"Task">;
  Report: OwnerFields<"Report">;
}>;

type OwnerFields<T extends OwnerRecord["_tag"]> = Omit<Extract<OwnerRecord, { _tag: T }>, "_tag">;

/**
 * Constructors and matchers for {@link TraceRecord}.
 */
export const TraceRecord = Data.taggedEnum<TraceRecord>();

/**
 * One event of a trace: its run-wide sequence, the owning Story step index, the virtual clock
 * milliseconds at capture, the tab it came from and what it records.
 */
export type TraceEvent = {
  readonly sequence: number;
  readonly step: number;
  readonly now: number;
  readonly tab: Tab;
  readonly record: TraceRecord;
};

/**
 * A finished run's trace: its Story's id, its app's id and fingerprint, its seed, every event in
 * the order it happened, and how it ended: `completed` with its end, or `failed` with its failure
 * (none when it failed before its end was taken); `cleanup` says whether every tab's cleanup held.
 *
 * **Details**
 *
 * A failed cleanup never reads `completed`.
 *
 * Sequences start at 1 and rise by 1 across every tab and open of the run. The run's own evidence sink
 * stamps them; the Runtime's evidence records carry none.
 */
export type Trace = {
  readonly storyId: string;
  readonly appId: string;
  readonly appFingerprint: string;
  readonly seed: Option.Option<number>;
  readonly events: ReadonlyArray<TraceEvent>;
  readonly outcome: "completed" | "failed";
  readonly end: Option.Option<{ readonly step: number; readonly now: number }>;
  readonly failure: Option.Option<string>;
  readonly cleanup: "done" | "failed";
};

// FLOW_STATE_ALLOW_UNKNOWN: a trace prints any value an input, key or memory holds.
const json = (value: unknown) => printValue(value, "json");

const attemptText = (attempt: Option.Option<string>) => Option.getOrElse(attempt, () => "-");

const targetText = (target: MemberTarget) =>
  MemberTarget.$match(target, {
    Only: () => "",
    Key: ({ key }) => ` ${json(key)}`,
    Nothing: () => " nothing",
  });

const memberText = (member: Member) =>
  `${member.kind} ${member.operation}${targetText(member.target)}`;

const partText = (part: Part) => `${part.at} ${part.node} -> ${part.target}`;

const listText = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? "" : ` ${label} [${items.join("; ")}]`;

/**
 * Renders one {@link WorldWord} or {@link StreamWord} as plain text.
 */
export const wordText = (word: WorldWord | StreamWord) =>
  isStreamWord(word)
    ? StreamWord.$match(word, {
        streamEmit: ({ streamId, keyText }) => `stream ${streamId} emit ${keyText}`,
        streamLive: ({ streamId, keyText }) => `stream ${streamId} live ${keyText}`,
        streamPing: ({ streamId, keyText }) => `stream ${streamId} ping ${keyText}`,
        streamDown: ({ streamId, keyText, summary }) =>
          `stream ${streamId} down ${keyText}${summary === "" ? "" : ` ${summary}`}`,
        streamFail: ({ streamId, keyText, summary }) =>
          `stream ${streamId} fail ${keyText} ${summary}`,
        streamClose: ({ streamId, keyText }) => `stream ${streamId} close ${keyText}`,
        streamCatchUpPage: ({ streamId, keyText }) => `stream ${streamId} catchUpPage ${keyText}`,
        streamIgnoreAbort: ({ streamId, keyText }) => `stream ${streamId} ignoreAbort ${keyText}`,
      })
    : WorldWord.$match(word, {
        control: ({ server, control, input }) => `${server.name}.${control} ${json(input)}`,
        wire: ({ server, endpoint, word: kind, at, times }) =>
          `${server.name}.${endpoint} ${kind}${kind === "release" ? "" : ` at ${at}`}${times > 1 ? ` ${times} times` : ""}`,
        late: ({ server, endpoint, after }) =>
          `${server.name}.${endpoint} late ${Duration.toMillis(Duration.fromInputUnsafe(after))} ms`,
        cleanup: ({ server, endpoint, outcome }) => `${server.name}.${endpoint} cleanup ${outcome}`,
        storage: ({ word: kind, reason }) =>
          `storage ${kind}${kind === "refuse" ? ` ${reason}` : ""}`,
        stored: ({ key, text }) => `storage put ${key} ${text}`,
        mutated: ({ kind }) => `storage mutate ${kind}`,
        network: ({ word: kind }) => `network ${kind}`,
        lockLost: ({ tab }) => `lock lost ${tab.name}`,
        locksAbsent: () => "locks absent",
      });

// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a dishonest death word: absent unless the Story writes it
const deathText = (inflight: string, hide: boolean, lostAcked: number | undefined) =>
  `${inflight === "land" ? ", inflight land" : ""}${hide ? "" : ", crash"}${lostAcked === undefined ? "" : `, ${lostAcked} acknowledged lost`}`;

/**
 * Renders one {@link Step} as plain text.
 */
// RETURN_TYPE: recursive: a scope's text holds its own steps' text.
export const stepText = (step: Step): string =>
  StepData.$match(step, {
    ensure: ({ actor }) => `ensure ${actorKey(actor)}`,
    create: ({ machine }) => `create ${machine}`,
    props: ({ actor, patch }) => `props ${actorKey(actor)} ${json(patch)}`,
    detach: ({ actor }) => `detach ${actorKey(actor)}`,
    send: ({ actor, event: { _tag, ...payload } }) =>
      `send ${actorKey(actor)} ${_tag} ${json(payload)}`,
    dispose: ({ actor, how }) => `${how} ${actorKey(actor)}`,
    disposeRuntime: ({ forget }) => (forget ? "disposeRuntime with forget" : "disposeRuntime"),
    world: ({ words }) => `world ${words.map(wordText).join(", ")}`,
    advance: ({ duration, suspended }) =>
      `advance ${Duration.toMillis(duration)} ms${suspended === true ? " suspended" : ""}`,
    advanceTo: ({ to }) => `advance to ${to}`,
    advanceNext: ({ next }) => `advance to the next deadline${matchText(next)}`,
    together: ({ steps }) => `together [${steps.map(stepText).join("; ")}]`,
    setContext: ({ actor, context }) => `setContext ${actorKey(actor)} ${json(context)}`,
    reload: ({ tab, reattach, inflight, hide, lostAcked }) =>
      `reload ${tab.name}${reattach ? "" : " without reattach"}${deathText(inflight, hide, lostAcked)}`,
    closeTab: ({ tab, inflight, hide, lostAcked }) =>
      `closeTab ${tab.name}${deathText(inflight, hide, lostAcked)}`,
    openTab: ({ tab, steps }) => `openTab ${tab.name} [${steps.map(stepText).join("; ")}]`,
    inTab: ({ tab, steps }) => `inTab ${tab.name} [${steps.map(stepText).join("; ")}]`,
    hide: ({ tab }) => `hide ${tab.name}`,
    show: ({ tab }) => `show ${tab.name}`,
    freeze: ({ tab }) => `freeze ${tab.name}`,
    resume: ({ tab }) => `resume ${tab.name}`,
    checkpoint: ({ name, settled }) =>
      `checkpoint ${name}${settled === undefined ? "" : ` at ${settled.machine}.${settled.operation} settled`}`,
    emits: ({ actor, emits }) => `emits ${actorKey(actor)} ${json(emits)}`,
    render: ({ component, transition }) =>
      `render ${component}${transition ? " (transition)" : ""}`,
    dehydrate: ({ label }) => `dehydrate ${label}`,
    hydrate: ({ from }) => `hydrate ${hydrateText(from)}`,
  });

/**
 * Where a hydrate step's payload comes from, as text: a given payload, a held label, or a source
 * Story's id and label.
 */
export const hydrateText = (from: HydrateFrom) =>
  HydrateFrom.$match(from, {
    Given: () => "a given payload",
    Held: ({ label }) => label,
    Source: ({ id, label }) => `${label} of ${id}`,
  });

/**
 * An `advance({ next })` address as text: each field it names.
 */
export const matchText = (next: DeadlineMatch) =>
  [
    Option.map(next.actor, (a) => ` actor ${actorKey(a)}`),
    Option.map(next.schedule, (s) => ` schedule ${s}`),
    Option.map(next.timer, (t) => ` timer ${t}`),
    Option.map(next.tab, (t) => ` tab ${t.name}`),
  ]
    .flatMap(Option.toArray)
    .join("");

const keyText = (key: Option.Option<Values>) =>
  Option.match(key, { onNone: () => "", onSome: (k) => ` key ${json(k)}` });

const evidenceText = (evidence: Evidence) =>
  Evidence.$match(evidence, {
    Turn: ({ actor, event, from, to, parts, members }) =>
      `turn ${actorKey(actor)} ${event} ${from} -> ${to}${listText("parts", parts.map(partText))}${listText("members", members.map(memberText))}`,
    Minted: ({ operation, attempt, actor, key }) =>
      `minted ${operation} ${attempt} for ${actorKey(actor)} key ${json(key)}`,
    Sent: ({ operation, attempt }) => `sent ${operation} ${attempt}`,
    Ended: ({ operation, attempt, channel, reason, actor }) =>
      `ended ${operation} ${attemptText(attempt)} ${channel} ${reason} for ${actorKey(actor)}`,
    Delivered: ({ operation, attempt, event, actor }) =>
      `delivered ${operation} ${attemptText(attempt)} as ${event} to ${actorKey(actor)}`,
    Parked: ({ operation, attempt }) => `parked ${operation} ${attemptText(attempt)}`,
    Unparked: ({ operation, attempt }) => `unparked ${operation} ${attemptText(attempt)}`,
    Recorded: ({ operation, attempt, why }) =>
      `recorded ${operation} ${attemptText(attempt)} ${why}`,
    Unhandled: ({ actor, event }) => `unhandled ${event} at ${actorKey(actor)}`,
    InvalidInput: ({ actor, operation }) => `invalid input to ${operation} at ${actorKey(actor)}`,
    RefetchDropped: ({ actor, operation }) =>
      `dropped refetch of ${operation} at ${actorKey(actor)}`,
    InvalidUpdate: ({ actor, store, operation }) =>
      `invalid success update of ${operation} at ${Option.getOrElse(store, () => actorKey(actor))}`,
    InvalidKey: ({ actor, store, operation, contract, field }) =>
      `writes of ${operation} name a key of ${contract} with no valid form at its field ${field}, at ${Option.getOrElse(store, () => actorKey(actor))}`,
    SendTargetAbsent: ({ actor, event, reason, sender }) =>
      `send ${event} to ${actorKey(actor)}${Option.match(sender, { onNone: () => "", onSome: (from) => ` from ${actorKey(from)}` })} dropped: SendTargetAbsent ${reason}`,
    Denied: ({ actor, event, reasons }) =>
      `denied ${event} at ${actorKey(actor)}${listText("reasons", reasons)}`,
    Schedule: ({ actor, schedule, address, action, key, reasons, dueAt, left }) =>
      `schedule ${schedule}${keyText(key)}${address === "" ? "" : ` of ${address}`} ${action} at ${actorKey(actor)}${Option.match(dueAt, { onNone: () => "", onSome: (at) => ` due ${String(at)}` })}${Option.match(left, { onNone: () => "", onSome: (ms) => ` with ${String(ms)} ms left` })}${listText("reasons", reasons)}`,
    Lane: ({ kind, operation, attempt }) => `lane ${kind} ${operation} ${attemptText(attempt)}`,
    Reported: ({ code, record, reason }) =>
      `reported ${code}${Option.match(record, { onNone: () => "", onSome: (key) => ` ${key}` })}: ${reason}`,
    Issue: ({ code, ending }) =>
      `issue ${code}${Option.match(ending, {
        onNone: () => "",
        onSome: (e) =>
          ` for ${e.operation} ${attemptText(e.attempt)} of ${Option.getOrElse(e.store, () => actorKey(e.actor))}`,
      })}`,
    Incarnated: ({ actor }) => `incarnated ${actorKey(actor)}`,
    Finished: ({ actor }) => `finished ${actorKey(actor)}`,
    RuntimeDisposed: () => "runtime disposed",
    Published: ({ actor, state, memory }) =>
      `published ${actorKey(actor)} ${state} ${json(memory)}`,
    HoldForgotten: ({ actor, operation, record }) =>
      `hold forgotten ${operation} of ${actorKey(actor)}: ${record}`,
    SlowWork: ({ work, input, ms, budgetMs }) =>
      `slow ${work} ${input}: ${ms} ms, budget ${budgetMs} ms`,
    TurnStorm: ({ actor, operation, failures }) =>
      `turn storm ${operation} of ${actorKey(actor)}: ${failures} failing endings for one input`,
    EndedWithWork: ({ actor, work, operation }) =>
      `ended with work ${actorKey(actor)}: ${work} ${operation} stopped`,
    ListRepair: ({ actor, address, keys }) =>
      `list repair ${address} at ${actorKey(actor)}${listText("dropped", keys)}`,
    Exited: ({ actor, address, fragment, exit }) =>
      `exit ${fragment}.${exit} of ${address} at ${actorKey(actor)}`,
    Called: ({ actor, address, fragment, callback }) =>
      `callback ${fragment}.${callback} of ${address} at ${actorKey(actor)}`,
    PropsChanged: ({ actor, props }) => `props of ${actorKey(actor)} ${json(props)}`,
    Emitted: ({ actor, address, name, payload }) =>
      `emitted ${name}${address === "" ? "" : ` of ${address}`} at ${actorKey(actor)} ${json(payload)}`,
    Heard: ({ actor, address, name, payload, handler, turn, commit }) =>
      `heard ${name}${address === "" ? "" : ` of ${address}`} at ${actorKey(actor)} #${handler} (turn #${turn}, commit #${commit}) ${json(payload)}`,
    DiscardedOnRelease: ({ actor, store, operation, count }) =>
      `discarded ${count} chunk(s) of ${operation} at ${Option.getOrElse(store, () => actorKey(actor))} on release`,
    DeliveryDenied: ({ actor, operation, event }) =>
      `delivery of ${operation} (${event}) denied at ${actorKey(actor)}`,
    Stale: (e) => `Stale ${entityDetail(e)}`,
    ContestedField: (e) => `ContestedField ${entityDetail(e)}`,
    HiddenOrder: (e) => `HiddenOrder ${entityDetail(e)}`,
    VersionRequiredOnDelta: (e) => `VersionRequiredOnDelta ${entityDetail(e)}`,
    PredictionFault: (e) => `PredictionFault ${entityDetail(e)}`,
    RecordHeld: (e) => `RecordHeld ${entityDetail(e)}`,
    RepairOverdue: (e) => `RepairOverdue ${entityDetail(e)}`,
    GuardContradicted: (e) => `GuardContradicted ${entityDetail(e)}`,
    StreamFlagged: ({ flag, operation, key }) => `stream ${operation} ${key} flagged ${flag}`,
    StreamDown: ({ actor, store, operation, reason }) =>
      `stream ${operation} down at ${Option.getOrElse(store, () => actorKey(actor))}: ${reason}`,
  });

const recordText = (record: TraceRecord) =>
  TraceRecord.$match(record, {
    Step: ({ index, step }) => `step ${index} ${stepText(step)}`,
    Request: ({ server, endpoint, input, status }) =>
      `request ${server}.${endpoint} ${json(input)} ${status}`,
    Write: ({ purpose, keys, acknowledges, status, reason }) =>
      `write ${purpose} [${keys.join(", ")}]${listText("acknowledges", acknowledges)} ${status}${Option.match(reason, { onNone: () => "", onSome: (r) => ` (${r})` })}`,
    Runtime: ({ evidence }) => evidenceText(evidence),
    Commit: (c) =>
      // oxlint-disable-next-line flow-state/owners-only -- Commit.cause is the causing Turn trace sequence number, not an Owner Task Cause
      `commit v${c.version}${Option.match(c.frame, { onNone: () => "", onSome: (f) => ` frame=${f}` })}${c.cause > 0 ? ` cause=#${c.cause}` : ""}${c.nowReads.length === 0 ? "" : ` now=[${c.nowReads.join(",")}]`}`,
    SelectorThrow: ({ actor, selector, snapshot, cached }) =>
      `selectorThrow at ${actorKey(actor)} selector=#${selector} snapshot=#${snapshot}${cached ? " (cached)" : ""}`,
    Task: ({ owner, task, key, phase, failed }) =>
      `task ${owner}#${task} ${key} ${phase}${failed ? ", cleanup failed" : ""}`,
    Report: ({ owner, heardBy, causes }) => `report ${owner} to its ${heardBy}: ${causes} causes`,
  });

/**
 * An Owner's record as a trace record.
 */
export const traceOfOwner = (record: OwnerRecord) =>
  OwnerRecord.$match(record, {
    Task: ({ _tag, ...task }) => TraceRecord.Task(task),
    Report: ({ _tag, ...report }) => TraceRecord.Report(report),
  });

/**
 * Prints a trace in the ungrouped line-per-event `"raw"` format.
 */
export const rawRender = (trace: Trace) =>
  [
    `story ${trace.storyId}`,
    ...trace.events.map(
      (e) =>
        `${e.sequence.toString().padStart(4)} ${e.tab.name}:${e.tab.open} ${recordText(e.record)}`,
    ),
    "",
  ].join("\n");
