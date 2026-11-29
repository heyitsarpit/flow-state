import type { Model } from "../inspect-model.ts";
import { escaped } from "../../render.ts";
import {
  counted,
  footer,
  type Paint,
  present,
  sectionHeader,
  WIDTH,
  widthOf,
  wrapWords,
} from "../text-layout.ts";

type MachineModel = Model["machines"][number];

type Transition = MachineModel["transitions"][number];

type StateModel = MachineModel["states"][number];

type Fragment = MachineModel["fragments"][number];

// One handler row before layout: its rail and indent, its label, what it does, and its tag.
type Row = {
  readonly lead: string;
  readonly under: string;
  readonly label: string;
  readonly text: string;
  readonly tag: string;
};

// A row's continuation: a label too long for its column prints alone, its text below.
const TAG_COLUMN = WIDTH - 16;

const joined = (parts: ReadonlyArray<string>) => present(parts).join(" · ");

/**
 * Parts packed into lines of a width, joined by ` · `: a part moves whole to the next line, and
 * only a part wider than a line is wrapped at its spaces.
 */
export const packed = (parts: ReadonlyArray<string>, width: number) => {
  const lines: Array<string> = [];

  for (const part of present(parts).flatMap((p) => p.split(" · "))) {
    const last = lines.at(-1);

    if (last !== undefined && widthOf(last) + 3 + widthOf(part) <= width)
      lines[lines.length - 1] = `${last} · ${part}`;
    else if (widthOf(part) <= width) lines.push(part);
    else lines.push(...wrapWords(part, width));
  }

  return lines;
};

const listed = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? "" : `${label} ${items.join(", ")}`;

const leafOf = (path: string) => path.slice(path.lastIndexOf(".") + 1);

const isFilling = (t: Transition) => /\.(?:exits|callbacks)\.[^.]+\[\d+\]$/u.test(t.place);

const isExit = (t: Transition) => /\.exits\.[^.]+\[\d+\]$/u.test(t.place);

const portOf = (t: Transition) => t.event.slice(t.event.indexOf(".") + 1);

const guardText = (guard: Transition["guards"][number]) => {
  const subject = guard.subject === null ? "" : ` ${guard.subject}`;
  const denies = listed(" denies", guard.denyCodes);

  switch (guard.kind) {
    case "State":
      return `in${subject}`;
    case "Check":
      return `check${denies}`;
    case "Idle":
      return `idle${subject}`;
    case "Retryable":
      return `retryable${subject}`;
    case "Port":
      return `port${subject}`;
  }
};

/**
 * What one alternative does, as a graph and explain print it: its target, what decides it, what it
 * changes, commits, raises, sends and emits, and its walk markers.
 */
export const alternativeText = (t: Transition) =>
  joined([
    t.target === null ? "stay" : `-> ${t.target}${t.history ? " by history" : ""}`,
    t.guards.length === 0
      ? ""
      : `${t.guards.length === 1 ? "guard" : "guards"} ${t.guards.map(guardText).join(", ")}`,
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

const eventsText = (machine: MachineModel) => {
  const internal = machine.events.filter((e) => !e.public).length;

  if (internal === machine.events.length && internal > 0) return counted(internal, "internal event");

  return `${counted(machine.events.length, "event")}${internal === 0 ? "" : ` (${internal} internal)`}`;
};

const indexOf = (t: Transition) => /\[(\d+)\]$/u.exec(t.place)?.[1] ?? "0";

const publicOf = (machine: MachineModel) =>
  new Set(machine.events.filter((e) => e.public).map((e) => e.name));

// Handlers of one event at one level: the first with its label, the rest after it on one line.
const eventRow = (machine: MachineModel, alternatives: ReadonlyArray<Transition>, lead: string) => {
  const [first, ...rest] = alternatives;

  if (first === undefined) return [];

  const label = isFilling(first)
    ? `${isExit(first) ? "exit" : "callback"} ${portOf(first)}`
    : `${first.event}[${indexOf(first)}]`;

  return [
    {
      lead,
      under: lead,
      label,
      text: [alternativeText(first), ...rest.map((t) => `[${indexOf(t)}] ${alternativeText(t)}`)]
        .filter((part) => part !== "")
        .join("; "),
      tag: isFilling(first) || publicOf(machine).has(first.event) ? "" : "internal",
    },
  ];
};

// A raise that only forwards: no target, guard, update, action, send or emit, one raise.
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

// A level's handlers, grouped by event in order; three or more events that each only forward a
// raise into one slot print as one row.
const levelRows = (machine: MachineModel, level: ReadonlyArray<Transition>, lead: string) => {
  const events = [...new Set(level.map((t) => t.event))];
  const byEvent = events.map((event) => level.filter((t) => t.event === event));
  const rows: Array<Row> = [];
  const pending: Array<ReadonlyArray<Transition>> = [];

  const flush = () => {
    if (pending.length >= 3) {
      const raises = pending.map((group) => group[0]?.raises[0] ?? "");
      const slot = slotOf(raises[0] ?? "");

      rows.push({
        lead,
        under: lead,
        label: pending.map((group) => group[0]?.event ?? "").join(", "),
        text: `stay · raise ${raises
          .map((raise, i) => (i === 0 ? raise : raise.slice(slot.length)))
          .join(", ")}`,
        tag: "",
      });
    } else rows.push(...pending.flatMap((group) => eventRow(machine, group, lead)));

    pending.splice(0);
  };

  for (const group of byEvent) {
    const raise = group[0]?.raises[0] ?? "";

    if (forwards(group) && (pending.length === 0 || slotOf(raise) === slotOf(pending[0]?.[0]?.raises[0] ?? "")))
      pending.push(group);
    else {
      flush();

      if (forwards(group)) pending.push(group);
      else rows.push(...eventRow(machine, group, lead));
    }
  }

  flush();

  return rows;
};

const fragmentsAt = (machine: MachineModel, path: string) =>
  machine.fragments.filter((f) => f.at === path);

const fragmentNote = (f: Fragment) =>
  f.kind === "subroutine"
    ? `subroutine ${f.id}${f.exits.length === 0 ? "" : ` (exits ${f.exits.join(", ")})`}`
    : `trait ${f.name} ${f.id}`;

const stateHead = (machine: MachineModel, state: StateModel, paint: Paint) => {
  const own = machine.transitions.filter((t) => t.from === state.path);
  const parent = state.parent;

  const notes = present([
    state.parent === null && state.path === machine.initial ? "initial" : "",
    parent !== null && machine.states.find((s) => s.path === parent)?.default === state.path
      ? `initial of ${leafOf(parent)}`
      : "",
    state.default === null ? "" : `default child ${leafOf(state.default)}`,
    ...fragmentsAt(machine, state.path).map(fragmentNote),
    state.terminal ? `terminal${own.length === 0 ? ", no handlers" : ""}` : "",
    ...state.markers,
  ]);

  const name = state.parent === null ? state.path : leafOf(state.path);

  return notes.length === 0 ? paint.bold(name) : sectionHeader(name, notes.join(", "), paint);
};

// A state's own rows and its children's blocks, as lines whose rows still need their columns.
const stateBlock = (
  machine: MachineModel,
  state: StateModel,
  paint: Paint,
): { readonly head: string; readonly items: ReadonlyArray<Item> } => {
  const own = machine.transitions.filter((t) => t.from === state.path);
  const children = machine.states.filter((s) => s.parent === state.path);

  return {
    head: stateHead(machine, state, paint),
    items: [
      ...levelRows(machine, own, "").map((row) => ({ kind: "row" as const, row })),
      ...children.map((child) => ({ kind: "child" as const, block: stateBlock(machine, child, paint) })),
    ],
  };
};

type Item =
  | { readonly kind: "row"; readonly row: Row }
  | {
      readonly kind: "child";
      readonly block: { readonly head: string; readonly items: ReadonlyArray<Item> };
    };

// Lays a block's items under their rails: own rows on the rail, children as branches whose rows
// sit indented under them.
const laid = (items: ReadonlyArray<Item>, indent: string, paint: Paint): Array<Row | string> =>
  items.flatMap((item, i) => {
    const last = i === items.length - 1;

    if (item.kind === "row")
      return [
        {
          ...item.row,
          lead: `${indent}${paint.dim(last ? "╰─ " : "│ ")}`,
          under: `${indent}${last ? "   " : paint.dim("│ ")}`,
        },
      ];

    const below = `${indent}${last ? "   " : paint.dim("│  ")}  `;

    return [
      `${indent}${paint.dim(last ? "╰─ " : "├─ ")}${item.block.head}`,
      ...nested(item.block.items, below, paint),
    ];
  });

// A child's rows: indented, with no rail of their own.
const nested = (items: ReadonlyArray<Item>, indent: string, paint: Paint): Array<Row | string> =>
  items.flatMap((item) =>
    item.kind === "row"
      ? [{ ...item.row, lead: indent, under: indent }]
      : [`${indent}${item.block.head}`, ...nested(item.block.items, `${indent}  `, paint)],
  );

// Rows in columns: labels padded to one column, tags to another.
const columns = (lines: ReadonlyArray<Row | string>) => {
  const rows = lines.filter((line): line is Row => typeof line !== "string");

  const labelEnd =
    Math.max(
      0,
      ...rows
        .filter((row) => !row.label.includes(", "))
        .map((row) => widthOf(row.lead) + widthOf(row.label)),
    ) + 1;

  return lines.flatMap((line) => {
    if (typeof line === "string") return [line];

    const head = `${line.lead}${line.label}`;
    const width = Math.min(labelEnd, 34);

    const pad = `${line.under}${" ".repeat(Math.max(1, width - widthOf(line.under)))}`;

    if (widthOf(head) >= width && line.label.includes(", "))
      return [head, ...packed([line.text], WIDTH - width).map((part) => `${pad}${part}`)];

    const start = `${head}${" ".repeat(Math.max(1, width - widthOf(head)))}`;
    const [first = "", ...rest] = packed([line.text], WIDTH - widthOf(start));

    const tagged =
      line.tag === ""
        ? first
        : `${first}${" ".repeat(Math.max(2, TAG_COLUMN - widthOf(start) - widthOf(first)))}${line.tag}`;

    return [`${start}${tagged}`, ...rest.map((part) => `${pad}${part}`)];
  });
};

const opText = (machine: MachineModel, op: Model["operations"][number]) => {
  const outcomes = machine.outcomes.filter((o) => o.operation === op.name);
  const plain = outcomes.filter((o) => !o.outcome.startsWith("failure "));
  const failures = outcomes.filter((o) => o.outcome.startsWith("failure "));

  return joined([
    `${op.verb === "write" ? "write" : op.verb === "stream" ? "stream" : "read"} ${op.contract}`,
    listed("key", op.keyFields),
    listed("input", op.inputFields),
    op.concurrency,
    op.verb === "write"
      ? `idempotent by ${op.idempotency === "attempt" ? "attempt" : op.idempotency.join(", ")}`
      : "",
    ...plain.map((o) => `${o.outcome} ${o.event}`),
    listed(
      "failure",
      failures.map((o) => `${o.outcome.slice("failure ".length)} -> ${o.event}`),
    ),
    ...machine.fragments
      .filter((f) => op.name.startsWith(`${f.name}.`))
      .map((f) => `(the events are those of ${f.kind} ${f.name}, ${f.id})`),
  ]);
};

// A titled list whose rows hang under their names: names padded to one column, text wrapped
// under its own column, the rail running down every row but the last.
const titled = (title: string, rows: ReadonlyArray<readonly [string, string]>, paint: Paint) => {
  if (rows.length === 0) return [];

  const width = Math.max(...rows.map(([name]) => widthOf(name))) + 2;

  return [
    paint.bold(title),
    ...rows.flatMap(([name, text], i) => {
      const last = i === rows.length - 1;
      const lead = last ? "  ╰─ " : "  │ ";
      const [first = "", ...rest] = packed([text], WIDTH - 4 - width);
      const under = `${last ? "     " : paint.dim("  │ ")}${" ".repeat(width)}`;

      return [
        `${paint.dim(lead)}${name.padEnd(width - (lead.length - 4))}${first}`,
        ...rest.map((part) => `${under}${part}`),
      ];
    }),
  ];
};

const contextRows = (machine: MachineModel) => {
  const reads = machine.contextReads.map((c) => `<- ${c.machine} ${c.fields.join(", ")}`);
  const width = Math.max(0, ...reads.map(widthOf)) + 2;

  return machine.contextReads.map(
    (c, i) =>
      [
        c.slot,
        c.onChange === null
          ? (reads[i] ?? "")
          : `${(reads[i] ?? "").padEnd(width)}on change -> ${c.onChange}`,
      ] as const,
  );
};

const slotRows = (machine: MachineModel) =>
  machine.fragments.map((f) => [
    f.name,
    joined([
      `${f.kind} ${f.id}${f.at === "" ? ", at the root" : ` at ${f.at}`}`,
      f.each === null
        ? ""
        : `each of ${f.each.of}${f.each.max === null ? "" : `, max ${f.each.max}`}`,
      listed("exits", f.kind === "subroutine" ? [] : f.exits),
      listed("callback", f.callbacks),
      listed("fills guard", f.guards),
    ]),
  ] as const);

const scheduleRows = (machine: MachineModel) =>
  machine.schedules.map((s) => [
    s.name,
    joined([
      s.state === "" ? "at the root" : `in ${s.state}`,
      `sends ${s.send}`,
      listed("armed on", [...(s.onEntry ? ["entry"] : []), ...s.armOn]),
      listed("disarmed by", s.disarmOn),
      listed("paused", s.pauseReasons),
      s.key === null ? "" : listed("key", s.key.map((f) => f.name)),
      s.restartOn ? "restartOn" : "",
    ]),
  ] as const);

const placementRows = (machine: MachineModel) =>
  machine.placements.map((p) => [
    p.operation,
    joined([p.state === "" ? "at the root" : `while ${p.state}`, p.each ? "each" : ""]),
  ] as const);

const rulesLine = (machine: MachineModel) => {
  const { invariants, turns, terminals } = machine.rules;

  const parts = present([
    listed(
      invariants.length === 1 ? "invariant" : "invariants",
      invariants.map((i) => (i.state === null ? i.name : `${i.name} in ${i.state}`)),
    ),
    listed(
      turns.length === 1 ? "turn" : "turns",
      turns.map((t) => t.name),
    ),
    listed(terminals.length === 1 ? "terminal" : "terminals", terminals),
  ]);

  if (parts.length === 0) return ["rules none"];

  const [first = "", ...rest] = packed(["rules", ...parts], WIDTH - 8);

  return [first, ...rest.map((line) => `${" ".repeat(8)}${line}`)];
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

const warningLine = (warnings: Model["warnings"]) => {
  const named = warnings.map((w) => `${w.code} (${w.subjects.join(", ")})`);
  const last = named.at(-1) ?? "";
  const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${last}` : last;

  return `  check: ${counted(warnings.length, "warning")}, ${list}`;
};

/**
 * One machine of a Model as `flow graph <machine>` prints it: its states as sections, nested
 * states under their parent, each handler a row under the state it is written on, then its
 * operations, context reads, slots, schedules, placements and rules, and a footer of counts and
 * the check's warnings.
 */
export const machineText = (model: Model, machine: MachineModel, paint: Paint) => {
  const root = machine.transitions.filter((t) => t.from === "");
  const tops = machine.states.filter((s) => s.parent === null);
  const warnings = warningsFor(model, machine);
  const ops = model.operations.filter((o) => o.machine === machine.id);
  const guards = machine.transitions.reduce((n, t) => n + t.guards.length, 0);
  const handlers = machine.transitions.length;
  const targeted = machine.transitions.filter((t) => t.target !== null).length;

  const sections: ReadonlyArray<ReadonlyArray<Row | string>> = [
    ...(root.length === 0
      ? []
      : [
          [
            sectionHeader("any state", "root handlers", paint),
            ...laid(
              levelRows(machine, root, "").map((row) => ({ kind: "row" as const, row })),
              "  ",
              paint,
            ),
          ],
        ]),
    ...tops.map((state) => {
      const block = stateBlock(machine, state, paint);

      return [block.head, ...laid(block.items, "  ", paint)];
    }),
  ];

  const tail = [
    ...(ops.length === 0
      ? []
      : titled("operations", ops.map((op) => [op.name, opText(machine, op)] as const), paint)),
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
      machine.emits.map((e) => [e.name, e.fields.map((f) => f.name).join(", ") || "no fields"] as const),
      paint,
    ),
    ...rulesLine(machine),
    ...(machine.placements.length === 0 && machine.schedules.length === 0
      ? ["placements none · schedules none"]
      : []),
  ];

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
    ...columns(sections.flatMap((lines) => [...lines, ""])),
    ...tail,
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(machine.id),
        counted(machine.states.length, "state"),
        `${counted(handlers, "handler")}, ${targeted} targeted`,
        counted(guards, "guard"),
        counted(ops.length, "op"),
        counted(machine.fragments.length, "slot"),
      ]),
      paint,
    ),
    ...(warnings.length === 0 ? [] : [warningLine(warnings)]),
  ];
};

const entryName = (model: Model, id: string) =>
  model.entries.find((e) => e.id === id)?.name ?? id;

/**
 * An app of a Model as `flow graph --app <id>` prints it: its machines, the context each reads
 * from which provider, the fragments each places, each operation contract with who commits or
 * reads it, the sends whose targets are chosen at run time, and a footer of counts and the check's
 * warnings.
 */
export const appText = (model: Model, paint: Paint) => {
  const lazy = model.entries.filter((e) => e.loading === "lazy").length;
  const fragments = model.machines.flatMap((m) => m.fragments.map((f) => ({ m, f })));
  const reads = model.machines.flatMap((m) => m.contextReads.map((c) => ({ m, c })));
  const contracts = [...new Set(model.operations.map((o) => o.contract))];

  const opsOf = (contract: string) =>
    model.operations.filter((o) => o.contract === contract);

  const idWidth = Math.max(0, ...model.machines.map((m) => widthOf(m.id))) + 2;

  const machineRows = model.machines.map((m) => {
    const timers = [...new Set(m.schedules.map((s) => s.name))];

    return [
      entryName(model, m.id),
      joined([
        `${m.id.padEnd(idWidth)}${m.persisted ? "persisted" : "not persisted"}`,
        counted(m.states.length, "state"),
        eventsText(m),
        listed("timers", timers),
      ]),
    ] as const;
  });

  const slotWidth = Math.max(0, ...reads.map(({ c }) => widthOf(c.slot)));
  const sources = reads.map(({ c }) => `${c.slot.padEnd(slotWidth)} <- ${c.instance ?? c.machine}`);
  const sourceWidth = Math.max(0, ...sources.map(widthOf)) + 2;
  const fieldWidth = Math.max(0, ...reads.map(({ c }) => widthOf(c.fields.join(", ")))) + 2;

  const readRows = reads.map(({ m, c }, i) => [
    entryName(model, m.id),
    `${(sources[i] ?? "").padEnd(sourceWidth)}${
      c.onChange === null ? c.fields.join(", ") : `${c.fields.join(", ").padEnd(fieldWidth)}=> ${c.onChange}`
    }`,
  ] as const);

  const fragmentRows = fragments.map(({ m, f }) => [
    entryName(model, m.id),
    joined([
      `${f.name} ${f.id} (${f.kind})`,
      f.at === "" ? "at the root" : `at ${f.at}`,
      f.each === null
        ? ""
        : `each of ${f.each.of}${f.each.max === null ? "" : `, max ${f.each.max}`}`,
      f.kind === "subroutine" ? listed("exits", f.exits) : "",
      listed("callback", f.callbacks),
      listed("fills guard", f.guards),
    ]),
  ] as const);

  const opRows = contracts.map((contract) => {
    const users = opsOf(contract);
    const machines = new Set(users.map((o) => o.machine));
    const verb = users[0]?.verb === "write" ? "write" : users[0]?.verb === "stream" ? "stream" : "read";

    return [
      contract,
      joined([
        `${verb} ${users.map((o) => `${entryName(model, o.machine)}.${o.name}`).join(", ")}`,
        machines.size > 1 ? `shared by ${machines.size} machines` : "",
      ]),
    ] as const;
  });

  const sends = model.sends.map(
    (s) => `${s.from} ${s.event} has ${s.count}${s.note === null ? "" : ` (${s.note})`}`,
  );

  const sendLines = wrapWords(
    `sends: ${sends.join("; ")}; a target is chosen when a turn runs, so no edge`,
    WIDTH - 2,
  ).map((line, i) => (i === 0 ? line : `  ${line}`));

  const warnings = model.warnings;

  return [
    sectionHeader(
      `app ${escaped(model.appId)}`,
      joined([
        `${counted(model.machines.length, "machine")} (${model.entries.length - lazy} eager, ${lazy} lazy)`,
        counted(fragments.length, "fragment"),
      ]),
      paint,
    ),
    "",
    ...titled("machines", machineRows, paint),
    ...(readRows.length === 0
      ? []
      : ["", ...titled("context reads (slot <- provider, the fields it reads, the event a change raises)", readRows, paint)]),
    ...(fragmentRows.length === 0 ? [] : ["", ...titled("fragments placed", fragmentRows, paint)]),
    ...(opRows.length === 0
      ? []
      : ["", ...titled("operations (contract, then who commits or reads it)", opRows, paint)]),
    ...(sends.length === 0 ? [] : ["", ...sendLines]),
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(model.appId),
        counted(model.machines.length, "machine"),
        counted(fragments.length, "fragment"),
        counted(reads.length, "context read"),
        counted(contracts.length, "operation"),
        counted(warnings.length, "warning"),
      ]),
      paint,
    ),
    ...(warnings.length === 0 ? [] : [warningLine(warnings)]),
  ];
};
