import { Option } from "effect";
import type { Model } from "../inspect-model.ts";
import { present } from "../text-layout.ts";
import { isExit, only, passesText, portOf } from "./graph-parts.ts";

type MachineModel = Model["machines"][number];

type Transition = MachineModel["transitions"][number];

const KEYWORDS = new Set([
  "end",
  "state",
  "note",
  "direction",
  "class",
  "classdef",
  "click",
  "style",
  "subgraph",
  "graph",
  "flowchart",
  "linkstyle",
  "default",
]);

// A name as a Mermaid id: letters, digits and underscores, starting with a letter, never a
// keyword.
const plainId = (name: string) => {
  const id = name.replaceAll(/[^A-Za-z0-9]/gu, "_");

  return /^[A-Za-z]/u.test(id) && !KEYWORDS.has(id.toLowerCase()) ? id : `n_${id}`;
};

/**
 * Stable Mermaid ids for names, in the order given: each name's plain form, and a name whose
 * plain form an earlier name took gets the next free numbered form, so `A_B` and `A.B` differ.
 */
export const idsOf = (names: ReadonlyArray<string>, taken: ReadonlySet<string> = new Set()) => {
  const used = new Set(taken);
  const ids = new Map<string, string>();

  for (const name of names) {
    const base = plainId(name);
    let id = base;

    for (let n = 2; used.has(id); n += 1) id = `${base}_${n}`;

    used.add(id);
    ids.set(name, id);
  }

  return ids;
};

// A label Mermaid prints as written: nothing that ends or opens a statement.
const plain = (text: string) =>
  text
    .replaceAll(/[";{}:#]/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

// A quoted flowchart label: anything but the quote that would end it.
const quoted = (text: string) => text.replaceAll(/["#]/gu, " ").replaceAll(/\s+/gu, " ").trim();

// What decides an edge besides a closure, in a few words: the subject's word around its name.
const GUARD_LABELS = {
  State: (subject: string) => `only in ${subject}`,
  Check: () => "",
  Idle: (subject: string) => `when ${subject} is idle`,
  Retryable: (subject: string) => `when ${subject} can retry`,
  Port: (subject: string) => `when ${subject} allows`,
} as const satisfies Record<Transition["guards"][number]["kind"], (subject: string) => string>;

const guardLabel = (guard: Transition["guards"][number]) =>
  GUARD_LABELS[guard.kind](guard.subject ?? "it");

const edgeLabel = (t: Transition) => {
  const codes = t.guards.flatMap((g) => (g.kind === "Check" ? g.denyCodes : []));
  const unless = codes.length === 0 ? "" : `unless ${codes.join(" or ")} denies`;

  return plain(
    present([
      isExit(t) ? `exit ${portOf(t)}` : t.event,
      unless,
      ...t.guards.map(guardLabel),
      t.history ? "by history" : "",
    ]).join(", "),
  );
};

const indent = (depth: number) => "    ".repeat(depth);

/**
 * One machine as a Mermaid state diagram: every state declared once by its path, compound states
 * holding their children, each targeted alternative an arrow from its state to its target labelled
 * with its event (a root handler's from every top-level state that is no terminal), a subroutine's
 * fragment inside its state, and a note per state naming its traits, raises and sends.
 */
export const stateDiagram = (machine: MachineModel) => {
  const ids = idsOf(machine.states.map((s) => s.path));

  const fragmentIds = idsOf(
    machine.fragments.map((f) => `${f.at}.${f.name}`),
    new Set(ids.values()),
  );

  const idOf = (path: string) => ids.get(path) ?? plainId(path);

  // A subroutine placed in a leaf state, drawn inside it as its one node.
  const subroutineLines = (path: string, depth: number) =>
    machine.fragments
      .filter((f) => f.at === path && f.kind === "subroutine")
      .flatMap((f) => {
        const id = fragmentIds.get(`${f.at}.${f.name}`) ?? plainId(f.name);

        return [`${indent(depth)}state "${f.id}" as ${id}`, `${indent(depth)}[*] --> ${id}`];
      });

  // RETURN_TYPE: a recursive declaration states the lines it returns.
  const declare = (path: string, depth: number): ReadonlyArray<string> => {
    const children = machine.states.filter((s) => s.parent === path);
    const head = `${indent(depth)}state "${path}" as ${idOf(path)}`;
    const first = machine.states.find((s) => s.path === path)?.default ?? children[0]?.path;
    const subs = subroutineLines(path, depth + 1);

    const subBlock =
      children.length > 0 && subs.length > 0 ? [`${indent(depth + 1)}--`, ...subs] : subs;

    const inside =
      children.length === 0
        ? subs
        : [
            ...Option.toArray(Option.fromUndefinedOr(first)).map(
              (start) => `${indent(depth + 1)}[*] --> ${idOf(start)}`,
            ),
            ...children.flatMap((child) => declare(child.path, depth + 1)),
            ...subBlock,
          ];

    return inside.length === 0 ? [head] : [`${head} {`, ...inside, `${indent(depth)}}`];
  };

  const tops = machine.states.filter((s) => s.parent === null);

  const rootFroms = (targetPath: string) =>
    tops.flatMap((s) => {
      if (s.terminal || s.path === targetPath) return [];

      if (!targetPath.startsWith(`${s.path}.`)) return [s.path];

      return machine.states
        .filter(
          (c) =>
            c.parent === s.path &&
            !c.terminal &&
            c.path !== targetPath &&
            !targetPath.startsWith(`${c.path}.`),
        )
        .map((c) => c.path);
    });

  const arrows = machine.transitions.flatMap((t) => {
    if (t.target === null) return [];

    const target = idOf(t.target);
    const label = edgeLabel(t);
    const froms = t.from === "" ? rootFroms(t.target) : [t.from];

    return froms.map((from) => `${indent(1)}${idOf(from)} --> ${target} : ${label}`);
  });

  const notes = machine.states.flatMap((state) => {
    const traits = machine.fragments.filter((f) => f.at === state.path && f.kind === "trait");
    const own = machine.transitions.filter((t) => t.from === state.path);

    const lines = [
      ...traits.map((f) => `trait ${f.name} is ${f.id}`),
      ...own.flatMap((t) => (t.raises.length === 0 ? [] : [`${t.event} ${passesText(t.raises)}`])),
      ...own.flatMap((t) =>
        t.sends === 0 ? [] : [`${t.event} sends ${t.sends} to a target chosen when it runs`],
      ),
    ];

    return only(lines.length > 0, [
      `${indent(1)}note right of ${idOf(state.path)}`,
      ...lines.map((line) => `${indent(2)}${plain(line)}`),
      `${indent(1)}end note`,
    ]);
  });

  return [
    "stateDiagram-v2",
    `${indent(1)}[*] --> ${idOf(machine.initial)}`,
    ...subroutineLines("", 1),
    ...tops.flatMap((s) => declare(s.path, 1)),
    ...arrows,
    ...machine.states.flatMap((s) => (s.terminal ? [`${indent(1)}${idOf(s.path)} --> [*]`] : [])),
    ...notes,
  ];
};

const domainOf = (id: string) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : id);

const machineStatesRange = (machine: MachineModel) => {
  const tops = machine.states.filter((s) => s.parent === null).map((s) => s.path);

  if (tops.length <= 3) return tops.join(", ");

  const end = machine.rules.terminals.at(-1) ?? tops.at(-1) ?? "";

  return `${tops[0] ?? ""} ... ${end}`;
};

const statesLabel = (machine: MachineModel, isLazy: boolean) => {
  const states = machineStatesRange(machine);

  return isLazy ? `${states} (lazy)` : states;
};

/**
 * An app as a Mermaid flowchart: its machines grouped by the domain their ids start with, its
 * operation contracts, a dotted arrow from each context provider to its reader, and a plain arrow
 * from each machine to the contracts it commits or reads. Sends have runtime-chosen targets and
 * are not drawn as edges.
 */
export const flowchart = (model: Model) => {
  const contracts = [...new Set(model.operations.map((o) => o.contract))];
  const machineIds = model.machines.map((m) => m.id);
  const lazySet = new Set(model.entries.filter((e) => e.loading === "lazy").map((e) => e.id));
  const ids = idsOf([...machineIds, ...contracts.map((c) => `op ${c}`)]);
  const domains = [...new Set(machineIds.map(domainOf))];
  const groups = idsOf([...domains, "Operations"], new Set(ids.values()));
  const idOf = (name: string) => ids.get(name) ?? plainId(name);

  const reads = model.machines.flatMap((m) =>
    m.contextReads.map(
      (c) =>
        `${indent(1)}${idOf(c.machine)} -. "${quoted(`context ${c.slot}: ${c.fields.join(", ")}`)}" .-> ${idOf(m.id)}`,
    ),
  );

  const uses = model.operations.map((o) => {
    const op = idOf(`op ${o.contract}`);

    if (o.verb === "write")
      return `${indent(1)}${idOf(o.machine)} -- "${plain(`commits ${o.name}`)}" --> ${op}`;

    const verb = o.verb === "stream" ? "streams" : "reads";

    return `${indent(1)}${op} -- "${plain(`${verb} ${o.name}`)}" --> ${idOf(o.machine)}`;
  });

  return [
    "flowchart LR",
    ...domains.flatMap((domain) => [
      `${indent(1)}subgraph ${groups.get(domain) ?? plainId(domain)}`,
      ...model.machines
        .filter((m) => domainOf(m.id) === domain)
        .map(
          (m) =>
            `${indent(2)}${idOf(m.id)}["${m.id}<br/>${plain(statesLabel(m, lazySet.has(m.id)))}"]`,
        ),
      `${indent(1)}end`,
    ]),
    ...only(contracts.length > 0, [
      `${indent(1)}subgraph ${groups.get("Operations") ?? "Operations"}`,
      ...contracts.map((c) => `${indent(2)}${idOf(`op ${c}`)}[["${c}"]]`),
      `${indent(1)}end`,
    ]),
    ...reads,
    ...uses,
  ];
};

/**
 * A diagram as Markdown: a heading naming what it draws, then one `mermaid` fence.
 */
export const fenced = (heading: string, lines: ReadonlyArray<string>) => [
  `## ${heading}`,
  "",
  "```mermaid",
  ...lines,
  "```",
  "",
];
