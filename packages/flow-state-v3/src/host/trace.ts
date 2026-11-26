import { printValue } from "./print.ts";
import { Data, Duration, Option } from "effect";
import { Evidence, type Member, MemberTarget, type Part } from "../core/evidence.ts";
import type { Values } from "../core/compiled.ts";
import { actorKey } from "../core/world.ts";
import type { Purpose } from "./host.ts";
import { OwnerRecord } from "./owners/owners.ts";
import type { Batch } from "./testing/fake-store.ts";
import type { CallEntry, CallName } from "./testing/fake.ts";
import { type Step, StepData, type TabOpen as Tab, WorldWord } from "./testing/steps.ts";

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
    acknowledges: ReadonlyArray<string>;
    status: Batch["status"];
  };
  Runtime: { evidence: Evidence };
  Task: OwnerFields<"Task">;
  Report: OwnerFields<"Report">;
}>;

// An Owner's record's fields, without its tag.
type OwnerFields<T extends OwnerRecord["_tag"]> = Omit<Extract<OwnerRecord, { _tag: T }>, "_tag">;

/**
 * Constructors and matchers for {@link TraceRecord}.
 */
export const TraceRecord = Data.taggedEnum<TraceRecord>();

/**
 * One event of a trace: its run-wide sequence, the tab it came from and what it records.
 */
export type TraceEvent = {
  readonly sequence: number;
  readonly tab: Tab;
  readonly record: TraceRecord;
};

/**
 * A finished run's trace: its Story's id and every event in the order it happened.
 *
 * **Details**
 *
 * Sequences start at 1 and rise by 1 across every tab and open of the run. The run's own evidence sink
 * stamps them; the Runtime's evidence records carry none.
 */
export type Trace = {
  readonly storyId: string;
  readonly events: ReadonlyArray<TraceEvent>;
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

const wordText = (word: WorldWord) =>
  WorldWord.$match(word, {
    control: ({ server, control, input }) => `${server.name}.${control} ${json(input)}`,
    wire: ({ server, endpoint, word: kind, at, times }) =>
      `${server.name}.${endpoint} ${kind}${kind === "release" ? "" : ` at ${at}`}${times > 1 ? ` ${times} times` : ""}`,
    late: ({ server, endpoint, after }) =>
      `${server.name}.${endpoint} late ${Duration.toMillis(Duration.fromInputUnsafe(after))} ms`,
    cleanup: ({ server, endpoint, outcome }) => `${server.name}.${endpoint} cleanup ${outcome}`,
    storage: ({ word: kind, reason }) => `storage ${kind}${kind === "refuse" ? ` ${reason}` : ""}`,
    stored: ({ key, text }) => `storage put ${key} ${text}`,
    mutated: ({ kind }) => `storage mutate ${kind}`,
    network: ({ word: kind }) => `network ${kind}`,
    lockLost: ({ tab }) => `lock lost ${tab.name}`,
    locksAbsent: () => "locks absent",
  });

// A death's words beyond the default: the inflight fate, a crash, and lost acknowledgements.
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a dishonest death word: absent unless the Story writes it
const deathText = (inflight: string, hide: boolean, lostAcked: number | undefined) =>
  `${inflight === "land" ? ", inflight land" : ""}${hide ? "" : ", crash"}${lostAcked === undefined ? "" : `, ${lostAcked} acknowledged lost`}`;

// RETURN_TYPE: recursive: a scope's text holds its own steps' text.
const stepText = (step: Step): string =>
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
    advance: ({ duration }) => `advance ${Duration.toMillis(duration)} ms`,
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
    checkpoint: ({ name }) => `checkpoint ${name}`,
    emits: ({ actor, emits }) => `emits ${actorKey(actor)} ${json(emits)}`,
  });

// A keyed schedule's key, as a trace line names it.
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
    InvalidUpdate: ({ actor, operation }) =>
      `invalid success update of ${operation} at ${actorKey(actor)}`,
    SendTargetAbsent: ({ actor, event, reason, sender }) =>
      `send ${event} to ${actorKey(actor)}${Option.match(sender, { onNone: () => "", onSome: (from) => ` from ${actorKey(from)}` })} dropped: SendTargetAbsent ${reason}`,
    Denied: ({ actor, event, reasons }) =>
      `denied ${event} at ${actorKey(actor)}${listText("reasons", reasons)}`,
    Paused: ({ actor, schedule, key, reasons, left }) =>
      `paused ${schedule}${keyText(key)} at ${actorKey(actor)} with ${String(left)} ms left${listText("reasons", reasons)}`,
    Resumed: ({ actor, schedule, key, dueAt }) =>
      `resumed ${schedule}${keyText(key)} at ${actorKey(actor)} due ${String(dueAt)}`,
    Lane: ({ kind, operation, attempt }) => `lane ${kind} ${operation} ${attemptText(attempt)}`,
    Reported: ({ code, record, reason }) =>
      `reported ${code}${Option.match(record, { onNone: () => "", onSome: (key) => ` ${key}` })}: ${reason}`,
    Issue: ({ code, ending }) =>
      `issue ${code}${Option.match(ending, {
        onNone: () => "",
        onSome: (e) => ` for ${e.operation} ${attemptText(e.attempt)} of ${actorKey(e.actor)}`,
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
    ListRepair: ({ actor, address, keys }) =>
      `list repair ${address} at ${actorKey(actor)}${listText("dropped", keys)}`,
    Exited: ({ actor, address, fragment, exit }) =>
      `exit ${fragment}.${exit} of ${address} at ${actorKey(actor)}`,
    Called: ({ actor, address, fragment, callback }) =>
      `callback ${fragment}.${callback} of ${address} at ${actorKey(actor)}`,
    PropsChanged: ({ actor, props }) => `props of ${actorKey(actor)} ${json(props)}`,
    Emitted: ({ actor, address, name, payload }) =>
      `emitted ${name}${address === "" ? "" : ` of ${address}`} at ${actorKey(actor)} ${json(payload)}`,
  });

const recordText = (record: TraceRecord) =>
  TraceRecord.$match(record, {
    Step: ({ index, step }) => `step ${index} ${stepText(step)}`,
    Request: ({ server, endpoint, input, status }) =>
      `request ${server}.${endpoint} ${json(input)} ${status}`,
    Write: ({ purpose, keys, acknowledges, status }) =>
      `write ${purpose} [${keys.join(", ")}]${listText("acknowledges", acknowledges)} ${status}`,
    Runtime: ({ evidence }) => evidenceText(evidence),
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

const renderers = {
  text: (trace: Trace) =>
    [
      `story ${trace.storyId}`,
      ...trace.events.map(
        (e) =>
          `${e.sequence.toString().padStart(4)} ${e.tab.name}:${e.tab.open} ${recordText(e.record)}`,
      ),
      "",
    ].join("\n"),
};

/**
 * Prints a trace.
 *
 * **When to use**
 *
 * To read what a Story run did, step by step, or to ask about a behaviour as two traces of one
 * Story.
 *
 * **Details**
 *
 * `"text"` prints a header naming the Story, then one line per event in sequence order: its
 * sequence, its tab as `name:open`, and the step with its arguments, the request with its server, endpoint,
 * input and status, the write with its purpose, keys and status, the evidence record with its
 * fields, or an Owner's task (Owner#number, key, phase) or close report. Two runs of one Story print
 * the same text.
 *
 * @example
 * ```ts
 * const run = await story.run()
 * console.log(render(run.trace, "text"))
 * ```
 */
export const render = (trace: Trace, format: keyof typeof renderers) => renderers[format](trace);
