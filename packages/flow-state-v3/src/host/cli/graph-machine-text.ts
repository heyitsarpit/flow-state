import { escaped } from "../../render.ts";
import type { Model } from "../inspect-model.ts";
import {
  counted,
  footer,
  type Paint,
  present,
  sectionHeader,
  WIDTH,
  widthOf,
} from "../text-layout.ts";
import {
  alternativeText,
  altSignature,
  contextRows,
  eventsText,
  formatPortList,
  isExit,
  isFilling,
  isTrivialStay,
  joined,
  leafOf,
  listed,
  type MachineModel,
  only,
  opBlockLines,
  packed,
  placementRows,
  portOf,
  rulesLines,
  scheduleRows,
  sentTextFor,
  titled,
  type Transition,
  warningLines,
  warningsFor,
} from "./graph-parts.ts";

type StateModel = MachineModel["states"][number];

type Fragment = MachineModel["fragments"][number];

// One handler row before layout: its label, what it does and its tag; `lead` and `under` are the
// rails its first and later lines start with, set where it is laid.
type Row = {
  readonly lead: string;
  readonly under: string;
  readonly label: string;
  readonly text: string;
  readonly tag: string;
};

// A line of a machine's view before its columns are set: plain text, or a handler row.
type Line = { readonly kind: "text"; readonly text: string } | ({ readonly kind: "row" } & Row);

// A state's block: its header, its own rows, then its children's blocks.
type Block = { readonly head: string; readonly items: ReadonlyArray<Item> };

type Item =
  | { readonly kind: "row"; readonly row: Row }
  | { readonly kind: "child"; readonly block: Block };

// The column a row's tag (`internal`) starts at.
const TAG_COLUMN = WIDTH - 16;

// The widest a label column grows: a longer label pushes its own text right.
const LABEL_MAX = 34;

const text = (value: string) => ({ kind: "text" as const, text: value });

const labelOf = (t: Transition) => {
  if (!isFilling(t)) return t.event;

  return `${isExit(t) ? "exit" : "callback"} ${portOf(t)}`;
};

// Handlers of one event at one level: the first with its label, subsequent alternatives as
// `; otherwise ...` (when earlier had guards) or `; else ...`.
const eventRow = (model: Model, machine: MachineModel, alternatives: ReadonlyArray<Transition>) =>
  alternatives.slice(0, 1).map((first) => {
    const parts = [alternativeText(first, sentTextFor(model, machine, first))];

    for (let i = 1; i < alternatives.length; i += 1) {
      const current = alternatives[i];
      const prev = alternatives[i - 1];

      if (current === undefined) continue;

      const connector = prev !== undefined && prev.guards.length > 0 ? "otherwise" : "else";

      const desc = isTrivialStay(current)
        ? "stay"
        : alternativeText(current, sentTextFor(model, machine, current));

      parts.push(`${connector} ${desc}`);
    }

    return {
      lead: "",
      under: "",
      label: labelOf(first),
      text: parts.join("; "),
      tag: "",
    };
  });

// A handler that only forwards one raise: no target, guard, update, action, emit or filling.
const forwards = (alternatives: ReadonlyArray<Transition>) =>
  alternatives.length === 1 &&
  alternatives.every(
    (t) =>
      t.target === null &&
      t.guards.length === 0 &&
      !t.updatesMemory &&
      t.actions.length === 0 &&
      t.emits.length === 0 &&
      t.raises.length === 1 &&
      !isFilling(t),
  );

const slotOf = (raise: string) => raise.slice(0, raise.indexOf("."));

const raiseOf = (group: ReadonlyArray<Transition>) => group[0]?.raises[0] ?? "";

// Three or more forwarding handlers into one slot, as one row naming every event.
const forwardRow = (machine: MachineModel, run: ReadonlyArray<ReadonlyArray<Transition>>) => {
  const slot = slotOf(raiseOf(run[0] ?? []));
  const fragment = machine.fragments.find((f) => f.name === slot);
  const target = fragment?.kind === "subroutine" ? "the subroutine" : slot;

  return {
    lead: "",
    under: "",
    label: run.map((group) => group[0]?.event ?? "").join(", "),
    text: `stay · passed to ${target}`,
    tag: "",
  };
};

// Consecutive event groups split into runs: forwarding handlers into one slot stay together.
const runsOf = (groups: ReadonlyArray<ReadonlyArray<Transition>>) => {
  const runs: Array<Array<ReadonlyArray<Transition>>> = [];

  for (const group of groups) {
    const run = runs.at(-1);
    const head = run?.[0];

    const joins =
      run !== undefined &&
      head !== undefined &&
      forwards(head) &&
      forwards(group) &&
      slotOf(raiseOf(head)) === slotOf(raiseOf(group));

    if (joins) run.push(group);
    else runs.push([group]);
  }

  return runs;
};

const singleExit = (
  rawRuns: ReadonlyArray<ReadonlyArray<ReadonlyArray<Transition>>>,
  index: number,
) => {
  const run = rawRuns[index];
  const firstGroup = run?.length === 1 ? run[0] : undefined;
  const head = firstGroup?.length === 1 ? firstGroup[0] : undefined;

  return head !== undefined && isExit(head) ? head : undefined;
};

const collectExitGroup = (
  rawRuns: ReadonlyArray<ReadonlyArray<ReadonlyArray<Transition>>>,
  start: number,
) => {
  const head = singleExit(rawRuns, start);
  const emptyExits: ReadonlyArray<Transition> = [];

  if (head === undefined) return { exits: emptyExits, lastIndex: start };

  const exits = [head];
  const sig = altSignature(head);
  let lastIndex = start;

  while (lastIndex + 1 < rawRuns.length) {
    const next = singleExit(rawRuns, lastIndex + 1);

    if (next === undefined || altSignature(next) !== sig) break;

    exits.push(next);
    lastIndex += 1;
  }

  return { exits, lastIndex };
};

// A level's handlers, grouped by event in order; three or more events that each only forward a
// raise into one slot print as one row, and identical exits on the same state group onto one row.
const levelRows = (model: Model, machine: MachineModel, level: ReadonlyArray<Transition>) => {
  const events = [...new Set(level.map((t) => t.event))];
  const groups = events.map((event) => level.filter((t) => t.event === event));
  const rawRuns = runsOf(groups);
  const grouped: Array<Row> = [];

  for (let i = 0; i < rawRuns.length; i += 1) {
    const run = rawRuns[i];

    if (run === undefined) continue;

    if (run.length >= 3) {
      grouped.push(forwardRow(machine, run));
      continue;
    }

    const { exits, lastIndex } = collectExitGroup(rawRuns, i);
    const head = exits[0];

    if (exits.length > 1 && head !== undefined) {
      grouped.push({
        lead: "",
        under: "",
        label: `exit ${formatPortList(exits.map(portOf))}`,
        text: `${alternativeText(head, sentTextFor(model, machine, head))} (a separate handler for each exit)`,
        tag: "",
      });
      i = lastIndex;
      continue;
    }

    grouped.push(...run.flatMap((group) => eventRow(model, machine, group)));
  }

  return grouped;
};

const fragmentNote = (f: Fragment) => {
  if (f.kind === "trait") return `trait ${f.name} ${f.id}`;

  return `subroutine ${f.id}${f.exits.length === 0 ? "" : ` · exits ${f.exits.join(", ")}`}`;
};

const initialOf = (machine: MachineModel, state: StateModel) => {
  if (state.parent === null) return state.path === machine.initial ? "initial" : "";

  const parent = machine.states.find((s) => s.path === state.parent);

  return parent?.default === state.path ? "initial" : "";
};

const terminalNote = (state: StateModel, handlers: number) => {
  if (!state.terminal) return "";

  return handlers === 0 ? "terminal, no handlers" : "terminal";
};

const stateHead = (machine: MachineModel, state: StateModel, paint: Paint) => {
  const own = machine.transitions.filter((t) => t.from === state.path);

  const notes = present([
    initialOf(machine, state),
    state.default === null ? "" : `default child ${leafOf(state.default)}`,
    ...machine.fragments.filter((f) => f.at === state.path).map(fragmentNote),
    terminalNote(state, own.length),
    ...state.markers,
  ]);

  const name = state.parent === null ? state.path : leafOf(state.path);

  return notes.length === 0 ? paint.bold(name) : sectionHeader(name, notes.join(", "), paint);
};

// RETURN_TYPE: a recursive block states its shape.
const stateBlock = (
  model: Model,
  machine: MachineModel,
  state: StateModel,
  paint: Paint,
): Block => ({
  head: stateHead(machine, state, paint),
  items: [
    ...levelRows(
      model,
      machine,
      machine.transitions.filter((t) => t.from === state.path),
    ).map((row) => ({ kind: "row" as const, row })),
    ...machine.states
      .filter((s) => s.parent === state.path)
      .map((child) => ({
        kind: "child" as const,
        block: stateBlock(model, machine, child, paint),
      })),
  ],
});

// A child's rows: indented, with no rail of their own.
// RETURN_TYPE: a recursive layout states the lines it returns.
const nested = (items: ReadonlyArray<Item>, indent: string): ReadonlyArray<Line> =>
  items.flatMap((item) =>
    item.kind === "row"
      ? [{ kind: "row" as const, ...item.row, lead: indent, under: indent }]
      : [text(`${indent}${item.block.head}`), ...nested(item.block.items, `${indent}  `)],
  );

// A block's items under their rails: own rows on the rail, children as branches whose rows sit
// indented under them.
const laid = (items: ReadonlyArray<Item>, paint: Paint) =>
  items.flatMap((item, i) => {
    const last = i === items.length - 1;

    if (item.kind === "row")
      return [
        {
          kind: "row" as const,
          ...item.row,
          lead: `  ${paint.dim(last ? "╰─ " : "│ ")}`,
          under: `  ${last ? "   " : paint.dim("│ ")}`,
        },
      ];

    return [
      text(`  ${paint.dim(last ? "╰─ " : "├─ ")}${item.block.head}`),
      ...nested(item.block.items, `  ${last ? "   " : paint.dim("│  ")}  `),
    ];
  });

const tagged = (start: string, first: string, tag: string) => {
  if (tag === "") return `${start}${first}`;

  const gap = Math.max(2, TAG_COLUMN - widthOf(start) - widthOf(first));

  return `${start}${first}${" ".repeat(gap)}${tag}`;
};

// One row in its columns: its label padded to the column, its text packed beside it, its tag at
// the tag column; a label of several events prints alone, its text below it.
const rowLines = (row: Row, width: number) => {
  const head = `${row.lead}${row.label}`;
  const pad = `${row.under}${" ".repeat(Math.max(1, width - widthOf(row.under)))}`;

  if (widthOf(head) >= width && row.label.includes(", "))
    return [head, ...packed([row.text], WIDTH - width).map((part) => `${pad}${part}`)];

  const start = `${head}${" ".repeat(Math.max(1, width - widthOf(head)))}`;
  // A tagged row's text stops short of the tag column, so the tag stays inside the width.
  const textWidth = (row.tag === "" ? WIDTH : TAG_COLUMN - 2) - widthOf(start);
  const [first = "", ...rest] = packed([row.text], textWidth);

  return [tagged(start, first, row.tag), ...rest.map((part) => `${pad}${part}`)];
};

// Every row of a view in one label column, as wide as its widest single label.
const columns = (lines: ReadonlyArray<Line>) => {
  const widths = lines.flatMap((line) =>
    line.kind === "row" && !line.label.includes(", ")
      ? [widthOf(line.lead) + widthOf(line.label)]
      : [],
  );

  const width = Math.min(Math.max(0, ...widths) + 1, LABEL_MAX);

  return lines.flatMap((line) => (line.kind === "text" ? [line.text] : rowLines(line, width)));
};

const handlerLines = (model: Model, machine: MachineModel, paint: Paint) => {
  const root = machine.transitions.filter((t) => t.from === "");

  const rootBlock = only(root.length > 0, [
    [
      text(paint.bold("any state")),
      ...laid(
        levelRows(model, machine, root).map((row) => ({ kind: "row" as const, row })),
        paint,
      ),
    ],
  ]);

  const stateBlocks = machine.states
    .filter((s) => s.parent === null)
    .map((state) => {
      const block = stateBlock(model, machine, state, paint);

      return [text(block.head), ...laid(block.items, paint)];
    });

  return columns([...rootBlock, ...stateBlocks].flatMap((lines) => [...lines, text("")]));
};

const spacedSection = (lines: ReadonlyArray<string>) => only(lines.length > 0, ["", ...lines]);

const tailLines = (model: Model, machine: MachineModel, paint: Paint) => {
  const ops = model.operations.filter((o) => o.machine === machine.id);
  const rules = rulesLines(machine);
  const opLines: Array<string> = [];

  for (const [i, op] of ops.entries()) {
    if (i > 0) opLines.push("");

    opLines.push(...opBlockLines(machine, op, paint));
  }

  const lines = [
    ...opLines,
    ...spacedSection(
      titled("reads from other machines (the event a change raises)", contextRows(machine), paint),
    ),
    ...spacedSection(titled("schedules", scheduleRows(machine), paint)),
    ...spacedSection(titled("placements", placementRows(machine), paint)),
    ...spacedSection(
      titled(
        "props",
        machine.propReactions.map((r) => [r.prop, `on change -> ${r.event}`] as const),
        paint,
      ),
    ),
    ...spacedSection(
      titled(
        "emits",
        machine.emits.map(
          (e) =>
            [
              e.name,
              listed(
                "fields",
                e.fields.map((f) => f.name),
              ),
            ] as const,
        ),
        paint,
      ),
    ),
  ];

  if (rules[0] !== "rules none") lines.push("", ...rules);

  return lines;
};

/**
 * One machine of a Model as `flow graph <machine>` prints it: its states as sections, nested
 * states under their parent, each handler a row under the state it is written on, then its
 * operations, context reads, schedules, placements and rules, and a footer of counts and
 * the check's warnings.
 */
export const machineText = (model: Model, machine: MachineModel, paint: Paint) => {
  const warnings = warningsFor(model, machine);
  const handlers = machine.transitions.length;
  const ops = model.operations.filter((o) => o.machine === machine.id).length;

  return [
    sectionHeader(
      escaped(machine.id),
      joined([
        machine.persisted ? "persisted" : "not persisted",
        counted(machine.states.length, "state"),
        eventsText(machine),
      ]),
      paint,
    ),
    "",
    ...handlerLines(model, machine, paint),
    ...tailLines(model, machine, paint),
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(machine.id),
        counted(machine.states.length, "state"),
        counted(handlers, "handler"),
        counted(ops, "operation"),
        counted(machine.fragments.length, "fragment"),
      ]),
      paint,
    ),
    ...warningLines(warnings),
  ];
};
