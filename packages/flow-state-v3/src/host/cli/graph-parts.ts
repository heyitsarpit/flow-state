import { Formatter } from "effect";
import type { Model } from "../inspect-model.ts";
import {
  chunked,
  counted,
  type Paint,
  present,
  WIDTH,
  widthOf,
  wrapWords,
} from "../text-layout.ts";

/**
 * One machine of a Model.
 */
export type MachineModel = Model["machines"][number];

/**
 * One transition of a machine: an alternative of a handler or a slot's filling.
 */
export type Transition = MachineModel["transitions"][number];

type Guard = Transition["guards"][number];

/**
 * The items when the condition holds, else none: a list part that is there or not.
 */
export const only = <A>(on: boolean, items: ReadonlyArray<A>) => (on ? items : []);

/**
 * Parts joined by ` · `, the empty ones left out.
 */
export const joined = (parts: ReadonlyArray<string>) => present(parts).join(" · ");

/**
 * A label and its items, or nothing when there are none.
 */
export const listed = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? "" : `${label} ${items.join(", ")}`;

/**
 * A state path's last name: `METHOD` of `SHIPPING.METHOD`.
 */
export const leafOf = (path: string) => path.slice(path.lastIndexOf(".") + 1);

/**
 * Parts packed into lines of a width, joined by ` · `: a part moves whole to the next line, a part
 * wider than a line is wrapped at its spaces, and a word wider than a line is cut.
 */
export const packed = (parts: ReadonlyArray<string>, width: number) => {
  const lines: Array<string> = [];

  for (const part of present(parts).flatMap((p) => p.split(" · "))) {
    const last = lines.at(-1);

    if (last !== undefined && widthOf(last) + 3 + widthOf(part) <= width)
      lines[lines.length - 1] = `${last} · ${part}`;
    else if (widthOf(part) <= width) lines.push(part);
    else lines.push(...wrapWords(part, width).flatMap((line) => chunked(line, width)));
  }

  return lines;
};

const FILLING = /\.(?:exits|callbacks)\.[^.]+\[\d+\]$/u;

const EXIT = /\.exits\.[^.]+\[\d+\]$/u;

/**
 * Whether a transition is a slot's filling: a host's handling of a fragment's exit or callback.
 */
export const isFilling = (t: Transition) => FILLING.test(t.place);

/**
 * Whether a filling handles a subroutine's exit.
 */
export const isExit = (t: Transition) => EXIT.test(t.place);

/**
 * A filling's port: `Passed` of `CHALLENGE.Passed`.
 */
export const portOf = (t: Transition) => t.event.slice(t.event.indexOf(".") + 1);

const NON_CHECK = {
  State: (subject: string) => `only in ${subject}`,
  Idle: (subject: string) => `when ${subject} is idle`,
  Retryable: (subject: string) => `when ${subject} can retry`,
  Port: (subject: string) => `when ${subject} allows`,
  Check: () => "",
} as const satisfies Record<Guard["kind"], (subject: string) => string>;

const nonCheckText = (guard: Guard) => NON_CHECK[guard.kind](guard.subject ?? "");

const targetText = (t: Transition) => {
  if (t.target === null) return "stay";

  return `-> ${t.target}${t.history ? ", at the child it left" : ""}`;
};

const unlessText = (t: Transition) => {
  const codes = t.guards.flatMap((g) => (g.kind === "Check" ? g.denyCodes : []));

  if (codes.length > 0) return `unless guard check denies ${codes.join(" or ")}`;

  if (t.guards.some((g) => g.kind === "Check")) return "unless guard check denies";

  return "";
};

const guardPhrase = (t: Transition) => {
  const others = present(t.guards.map(nonCheckText));

  return present([targetText(t), ...others, unlessText(t)]).join(" ");
};

const sendsPhrase = (t: Transition, sendText: string) => {
  if (t.sends === 0) return "";

  if (sendText !== "") return sendText;

  return `sends ${t.sends} (targets chosen at run time)`;
};

/**
 * Formats fragment raises as `passes Event to slot`.
 */
export const passesText = (raises: ReadonlyArray<string>) => {
  if (raises.length === 0) return "";

  const bySlot = new Map<string, Array<string>>();

  for (const r of raises) {
    const dot = r.indexOf(".");

    if (dot < 0) return listed("passes", raises);

    const slot = r.slice(0, dot);
    const event = r.slice(dot + 1);
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), event]);
  }

  return [...bySlot.entries()]
    .map(([slot, events]) => `passes ${events.join(", ")} to ${slot}`)
    .join(" · ");
};

/**
 * What one alternative does, as graph and explain print it: its target, what decides it, what it
 * changes, the operations it runs, what it raises, sends and emits, and its walk markers.
 */
export const alternativeText = (t: Transition, sendText = "") =>
  joined([
    guardPhrase(t),
    t.updatesMemory ? "updates memory" : "",
    listed(
      "runs",
      t.actions.flatMap((a) =>
        a.operation === null ? [] : [`${a.kind.toLowerCase()} ${a.operation}`],
      ),
    ),
    passesText(t.raises),
    sendsPhrase(t, sendText),
    listed("emits", t.emits),
    listed("marked", t.markers),
  ]);

/**
 * A machine's events counted: `17 events (3 internal)`, or `1 internal event` when all are.
 */
export const eventsText = (machine: MachineModel) => {
  const internal = machine.events.filter((e) => !e.public).length;

  if (internal > 0 && internal === machine.events.length)
    return counted(internal, "internal event");

  return `${counted(machine.events.length, "event")}${internal === 0 ? "" : ` (${internal} internal)`}`;
};

/**
 * An operation's verb as a graph prints it: write, stream, or read for a lookup.
 */
export const verbOf = (verb: string) => (verb === "write" || verb === "stream" ? verb : "read");

/**
 * A titled list whose rows hang under their names: names padded to one column, text packed under
 * its own column, the rail running down every row but the last.
 */
export const titled = (
  title: string,
  rows: ReadonlyArray<readonly [string, string]>,
  paint: Paint,
) => {
  const width = Math.max(0, ...rows.map(([name]) => widthOf(name))) + 2;

  const items = rows.flatMap(([name, text], i) => {
    const last = i === rows.length - 1;
    const lead = last ? "  ╰─ " : "  │ ";
    const [first = "", ...rest] = packed([text], WIDTH - 5 - width);
    const under = `${last ? "     " : paint.dim("  │ ")}${" ".repeat(width)}`;

    return [
      `${paint.dim(lead)}${name.padEnd(width - (lead.length - 4))}${first}`,
      ...rest.map((part) => `${under}${part}`),
    ];
  });

  return only(rows.length > 0, [paint.bold(title), ...items]);
};

/**
 * The check's warnings a machine's view names: those about the machine, its fragments or the
 * contracts it writes.
 */
export const warningsFor = (model: Model, machine: MachineModel) => {
  const about = new Set([
    machine.id,
    ...machine.fragments.map((f) => f.id),
    ...model.operations.filter((o) => o.machine === machine.id).map((o) => o.contract),
  ]);

  return model.warnings.filter((w) => w.subjects.some((s) => about.has(s)));
};

const VERB_WORDS = { write: "writes", stream: "streams", read: "reads" } as const;

/**
 * Formats a machine operation block with its outcome routes and failure mapping lines.
 */
export const opBlockLines = (
  machine: MachineModel,
  op: Model["operations"][number],
  paint: Paint,
) => {
  const slot = op.name.includes(".")
    ? machine.fragments.find((f) => op.name.startsWith(`${f.name}.`))
    : undefined;

  const ownerNote = slot === undefined ? "" : `(${slot.kind} ${slot.name})`;

  const head = joined([
    `operation ${op.name}${ownerNote === "" ? "" : ` ${ownerNote}`}`,
    `${VERB_WORDS[verbOf(op.verb)]} ${op.contract}`,
    op.concurrency === "" ? "" : `concurrency ${op.concurrency}`,
    op.verb === "write" && op.idempotency === "attempt" ? "idempotency by attempt" : "",
    op.verb === "write" && op.idempotency !== "attempt"
      ? listed("idempotency by", op.idempotency)
      : "",
  ]);

  const outcomes = machine.outcomes.filter((o) => o.operation === op.name);
  const nonFailure = outcomes.filter((o) => !o.outcome.startsWith("failure "));

  const failureItems = outcomes
    .filter((o) => o.outcome.startsWith("failure "))
    .map((o) => `${o.outcome.slice("failure ".length)} -> ${o.event}`);

  const subrows = present([
    joined(nonFailure.map((o) => `${o.outcome} ${o.event}`)),
    failureItems.length === 0 ? "" : `failure: ${failureItems.join(", ")}`,
  ]);

  return [
    paint.bold(head),
    ...subrows.map((row, i) => `${paint.dim(i === subrows.length - 1 ? "  ╰─ " : "  │ ")}${row}`),
  ];
};

/**
 * Formats a machine's context-read rows for `flow graph <machine>`.
 */
export const contextRows = (machine: MachineModel) =>
  machine.contextReads.map(
    (c) =>
      [
        `${c.machine} ${c.fields.join(", ")}`,
        c.onChange === null ? "(no event)" : `-> ${c.onChange}`,
      ] as const,
  );

/**
 * Formats a machine's schedule rows for `flow graph <machine>`.
 */
export const scheduleRows = (machine: MachineModel) =>
  machine.schedules.map(
    (s) =>
      [
        s.name,
        joined([
          s.state === "" ? "at the root" : `in ${s.state}`,
          `sends ${s.send}`,
          listed("armed on", [...only(s.onEntry, ["entry"]), ...s.armOn]),
          listed("disarmed by", s.disarmOn),
          listed("paused", s.pauseReasons),
          listed(
            "key",
            (s.key ?? []).map((f) => f.name),
          ),
          s.restartOn ? "restartOn" : "",
        ]),
      ] as const,
  );

/**
 * Formats a machine's placement rows for `flow graph <machine>`.
 */
export const placementRows = (machine: MachineModel) =>
  machine.placements.map(
    (p) =>
      [
        p.operation,
        joined([p.state === "" ? "at the root" : `while ${p.state}`, p.each ? "each" : ""]),
      ] as const,
  );

const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);

/**
 * Formats a machine's declared rules line for `flow graph <machine>`.
 */
export const rulesLines = (machine: MachineModel) => {
  const { invariants, turns, terminals } = machine.rules;

  const parts = present([
    listed(
      plural(invariants.length, "invariant"),
      invariants.map((i) => (i.state === null ? i.name : `${i.name} in ${i.state}`)),
    ),
    listed(
      plural(turns.length, "turn"),
      turns.map((t) => t.name),
    ),
    listed(plural(terminals.length, "terminal"), terminals),
  ]);

  const [first = "", ...rest] = packed(["rules", ...parts], WIDTH - 8);

  return parts.length === 0
    ? ["rules none"]
    : [first, ...rest.map((line) => `${" ".repeat(8)}${line}`)];
};

/**
 * Whether a transition alternative is an unguarded `stay` with no side effects.
 */
export const isTrivialStay = (t: Transition) =>
  t.target === null &&
  t.guards.length === 0 &&
  !t.updatesMemory &&
  t.actions.length === 0 &&
  t.raises.length === 0 &&
  t.sends === 0 &&
  t.emits.length === 0;

/**
 * Formats a transition's dynamic send summary from the app Model.
 */
export const sentTextFor = (model: Model, machine: MachineModel, t: Transition) => {
  if (t.sends === 0) return "";

  const found = model.sends.find(
    (s) => s.from === machine.id && s.place === t.place && s.event === t.event,
  );

  if (found === undefined || found.note === null) return "";

  const events = [
    ...new Set(
      found.note
        .replace(/^sends /u, "")
        .split(", ")
        .filter((e) => e !== ""),
    ),
  ];

  if (events.length === 0) return "";

  const takers = model.machines.filter(
    (other) =>
      other.id !== machine.id &&
      events.some((event) => other.events.some((e) => e.public && e.name === event)),
  );

  const [onlyTaker, ...moreTakers] = takers;
  const target = onlyTaker !== undefined && moreTakers.length === 0 ? onlyTaker.id : "a target";
  const sorted = events.toSorted();

  const eventPhrase =
    sorted.length <= 1
      ? sorted.join("")
      : `${sorted.slice(0, -1).join(", ")} and ${sorted.at(-1) ?? ""}`;

  return `sends ${eventPhrase} to ${target} chosen when it runs`;
};

/**
 * Canonical signature comparing two transition alternatives for exit grouping.
 */
export const altSignature = (t: Transition) =>
  Formatter.formatJson({
    target: t.target,
    history: t.history,
    guards: t.guards,
    updatesMemory: t.updatesMemory,
    actions: t.actions,
    raises: t.raises,
    sends: t.sends,
    emits: t.emits,
    markers: t.markers,
  });

/**
 * Formats port names with `or` before the last port.
 */
export const formatPortList = (ports: ReadonlyArray<string>) =>
  ports.length <= 1 ? ports.join("") : `${ports.slice(0, -1).join(", ")} or ${ports.at(-1) ?? ""}`;

/**
 * The footer's check line, when there are warnings: each warning's code and what it names.
 */
export const warningLines = (warnings: Model["warnings"]) => {
  const named = warnings.map((w) => `${w.code} (${w.subjects.join(", ")})`);
  const last = named.at(-1) ?? "";
  const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${last}` : last;

  const lines = wrapWords(`check: ${counted(warnings.length, "warning")}, ${list}`, WIDTH - 2);

  return only(
    warnings.length > 0,
    lines.map((line, i) => (i === 0 ? `  ${line}` : `         ${line}`)),
  );
};
