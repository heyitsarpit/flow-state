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

const GUARD_WORDS = {
  State: "in",
  Check: "check",
  Idle: "idle",
  Retryable: "retryable",
  Port: "port",
} as const satisfies Record<Guard["kind"], string>;

const guardText = (guard: Guard) =>
  present([GUARD_WORDS[guard.kind], guard.subject ?? "", listed("denies", guard.denyCodes)]).join(
    " ",
  );

const targetText = (t: Transition) => {
  if (t.target === null) return "stay";

  return `-> ${t.target}${t.history ? " by history" : ""}`;
};

const guardsText = (t: Transition) =>
  listed(t.guards.length === 1 ? "guard" : "guards", t.guards.map(guardText));

/**
 * What one alternative does, as graph and explain print it: its target, what decides it, what it
 * changes, the operations it runs, what it raises, sends and emits, and its walk markers.
 */
export const alternativeText = (t: Transition) =>
  joined([
    targetText(t),
    guardsText(t),
    t.updatesMemory ? "updates memory" : "",
    listed(
      "runs",
      t.actions.flatMap((a) =>
        a.operation === null ? [] : [`${a.kind.toLowerCase()} ${a.operation}`],
      ),
    ),
    listed("raises", t.raises),
    t.sends === 0 ? "" : `sends ${t.sends} (targets chosen at run time)`,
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
