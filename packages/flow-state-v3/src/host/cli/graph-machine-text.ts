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
  eventsText,
  isExit,
  isFilling,
  joined,
  leafOf,
  listed,
  type MachineModel,
  only,
  packed,
  portOf,
  titled,
  type Transition,
  verbOf,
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

const indexOf = (t: Transition) => /\[(\d+)\]$/u.exec(t.place)?.[1] ?? "0";

const labelOf = (t: Transition) => {
  if (!isFilling(t)) return `${t.event}[${indexOf(t)}]`;

  return `${isExit(t) ? "exit" : "callback"} ${portOf(t)}`;
};

// Handlers of one event at one level: the first with its label, the rest after it on its line.
const eventRow = (publicEvents: ReadonlySet<string>, alternatives: ReadonlyArray<Transition>) =>
  alternatives.slice(0, 1).map((first) => ({
    lead: "",
    under: "",
    label: labelOf(first),
    text: [
      alternativeText(first),
      ...alternatives.slice(1).map((t) => `[${indexOf(t)}] ${alternativeText(t)}`),
    ].join("; "),
    tag: isFilling(first) || publicEvents.has(first.event) ? "" : "internal",
  }));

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
const forwardRow = (run: ReadonlyArray<ReadonlyArray<Transition>>) => {
  const raises = run.map(raiseOf);
  const slot = slotOf(raises[0] ?? "");

  return {
    lead: "",
    under: "",
    label: run.map((group) => group[0]?.event ?? "").join(", "),
    text: `stay · raise ${raises.map((raise, i) => (i === 0 ? raise : raise.slice(slot.length))).join(", ")}`,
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

// A level's handlers, grouped by event in order; three or more events that each only forward a
// raise into one slot print as one row.
const levelRows = (machine: MachineModel, level: ReadonlyArray<Transition>) => {
  const publicEvents = new Set(machine.events.filter((e) => e.public).map((e) => e.name));
  const events = [...new Set(level.map((t) => t.event))];
  const groups = events.map((event) => level.filter((t) => t.event === event));

  return runsOf(groups).flatMap((run) =>
    run.length >= 3 ? [forwardRow(run)] : run.flatMap((group) => eventRow(publicEvents, group)),
  );
};

const fragmentNote = (f: Fragment) => {
  if (f.kind === "trait") return `trait ${f.name} ${f.id}`;

  return `subroutine ${f.id}${f.exits.length === 0 ? "" : ` (exits ${f.exits.join(", ")})`}`;
};

const initialOf = (machine: MachineModel, state: StateModel) => {
  if (state.parent === null) return state.path === machine.initial ? "initial" : "";

  const parent = machine.states.find((s) => s.path === state.parent);

  return parent?.default === state.path ? `initial of ${leafOf(parent.path)}` : "";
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
const stateBlock = (machine: MachineModel, state: StateModel, paint: Paint): Block => ({
  head: stateHead(machine, state, paint),
  items: [
    ...levelRows(
      machine,
      machine.transitions.filter((t) => t.from === state.path),
    ).map((row) => ({ kind: "row" as const, row })),
    ...machine.states
      .filter((s) => s.parent === state.path)
      .map((child) => ({ kind: "child" as const, block: stateBlock(machine, child, paint) })),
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

const outcomeText = (machine: MachineModel, operation: string) => {
  const outcomes = machine.outcomes.filter((o) => o.operation === operation);
  const failure = "failure ";

  return [
    ...outcomes.filter((o) => !o.outcome.startsWith(failure)).map((o) => `${o.outcome} ${o.event}`),
    listed(
      "failure",
      outcomes
        .filter((o) => o.outcome.startsWith(failure))
        .map((o) => `${o.outcome.slice(failure.length)} -> ${o.event}`),
    ),
  ];
};

const opText = (machine: MachineModel, op: Model["operations"][number]) =>
  joined([
    `${verbOf(op.verb)} ${op.contract}`,
    listed("key", op.keyFields),
    listed("input", op.inputFields),
    op.concurrency,
    op.verb === "write" && op.idempotency === "attempt" ? "idempotent by attempt" : "",
    op.verb === "write" && op.idempotency !== "attempt"
      ? listed("idempotent by", op.idempotency)
      : "",
    ...outcomeText(machine, op.name),
    ...machine.fragments
      .filter((f) => op.name.startsWith(`${f.name}.`))
      .map((f) => `(the events are those of ${f.kind} ${f.name}, ${f.id})`),
  ]);

const contextRows = (machine: MachineModel) => {
  const reads = machine.contextReads.map((c) => `<- ${c.machine} ${c.fields.join(", ")}`);
  const width = Math.max(0, ...reads.map(widthOf)) + 2;

  return machine.contextReads.map((c, i) => {
    const read = reads[i] ?? "";

    return [
      c.slot,
      c.onChange === null ? read : `${read.padEnd(width)}on change -> ${c.onChange}`,
    ] as const;
  });
};

const eachText = (f: Fragment) => {
  if (f.each === null) return "";

  return `each of ${f.each.of}${f.each.max === null ? "" : `, max ${f.each.max}`}`;
};

const slotRows = (machine: MachineModel) =>
  machine.fragments.map(
    (f) =>
      [
        f.name,
        joined([
          `${f.kind} ${f.id}${f.at === "" ? ", at the root" : ` at ${f.at}`}`,
          eachText(f),
          listed("callback", f.callbacks),
          listed("fills guard", f.guards),
        ]),
      ] as const,
  );

const scheduleRows = (machine: MachineModel) =>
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

const placementRows = (machine: MachineModel) =>
  machine.placements.map(
    (p) =>
      [
        p.operation,
        joined([p.state === "" ? "at the root" : `while ${p.state}`, p.each ? "each" : ""]),
      ] as const,
  );

const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);

const rulesLines = (machine: MachineModel) => {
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

const handlerLines = (machine: MachineModel, paint: Paint) => {
  const root = machine.transitions.filter((t) => t.from === "");

  const rootBlock = only(root.length > 0, [
    [
      text(sectionHeader("any state", "root handlers", paint)),
      ...laid(
        levelRows(machine, root).map((row) => ({ kind: "row" as const, row })),
        paint,
      ),
    ],
  ]);

  const stateBlocks = machine.states
    .filter((s) => s.parent === null)
    .map((state) => {
      const block = stateBlock(machine, state, paint);

      return [text(block.head), ...laid(block.items, paint)];
    });

  return columns([...rootBlock, ...stateBlocks].flatMap((lines) => [...lines, text("")]));
};

const tailLines = (model: Model, machine: MachineModel, paint: Paint) => {
  const ops = model.operations.filter((o) => o.machine === machine.id);
  const bare = machine.placements.length === 0 && machine.schedules.length === 0;

  return [
    ...titled(
      "operations",
      ops.map((op) => [op.name, opText(machine, op)] as const),
      paint,
    ),
    ...titled("context", contextRows(machine), paint),
    ...titled("slots", slotRows(machine), paint),
    ...titled("schedules", scheduleRows(machine), paint),
    ...titled("placements", placementRows(machine), paint),
    ...titled(
      "props",
      machine.propReactions.map((r) => [r.prop, `on change -> ${r.event}`] as const),
      paint,
    ),
    ...titled(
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
    ...rulesLines(machine),
    ...only(bare, ["placements none · schedules none"]),
  ];
};

/**
 * One machine of a Model as `flow graph <machine>` prints it: its states as sections, nested
 * states under their parent, each handler a row under the state it is written on, then its
 * operations, context reads, slots, schedules, placements and rules, and a footer of counts and
 * the check's warnings.
 */
export const machineText = (model: Model, machine: MachineModel, paint: Paint) => {
  const warnings = warningsFor(model, machine);
  const guards = machine.transitions.reduce((n, t) => n + t.guards.length, 0);
  const handlers = machine.transitions.length;
  const targeted = machine.transitions.filter((t) => t.target !== null).length;
  const ops = model.operations.filter((o) => o.machine === machine.id).length;

  return [
    sectionHeader(
      escaped(machine.id),
      joined([
        machine.persisted ? "persisted" : "not persisted",
        counted(machine.states.length, "state"),
        counted(handlers, "handler"),
        eventsText(machine),
      ]),
      paint,
    ),
    paint.dim(
      "place ids are states.<STATE>.on.<Event>[i] (root: on.<Event>[i]), as the trace prints them",
    ),
    "",
    ...handlerLines(machine, paint),
    ...tailLines(model, machine, paint),
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(machine.id),
        counted(machine.states.length, "state"),
        `${counted(handlers, "handler")}, ${targeted} targeted`,
        counted(guards, "guard"),
        counted(ops, "op"),
        counted(machine.fragments.length, "slot"),
      ]),
      paint,
    ),
    ...warningLines(warnings),
  ];
};
