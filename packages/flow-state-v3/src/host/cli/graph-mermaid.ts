import type { Model } from "../inspect-model.ts";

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
const plain = (text: string) => text.replaceAll(/[";{}:#]/gu, " ").replaceAll(/\s+/gu, " ").trim();

// A quoted flowchart label: anything but the quote that would end it.
const quoted = (text: string) => text.replaceAll(/["#]/gu, " ").replaceAll(/\s+/gu, " ").trim();

const guardLabel = (guard: Transition["guards"][number]) => {
  switch (guard.kind) {
    case "State":
      return `only in ${guard.subject ?? "a state"}`;
    case "Check":
      return "";
    case "Idle":
      return `when ${guard.subject ?? "its lane"} is idle`;
    case "Retryable":
      return `when ${guard.subject ?? "its lane"} can retry`;
    case "Port":
      return `when ${guard.subject ?? "its port"} allows`;
  }
};

const portOf = (t: Transition) => t.event.slice(t.event.indexOf(".") + 1);

const edgeLabel = (t: Transition) => {
  const codes = t.guards.flatMap((g) => (g.kind === "Check" ? g.denyCodes : []));

  return plain(
    [
      /\.exits\.[^.]+\[\d+\]$/u.test(t.place) ? `exit ${portOf(t)}` : t.event,
      ...(codes.length === 0 ? [] : [`denied by ${codes.join(" or ")}`]),
      ...t.guards
        .filter((g) => g.kind !== "Check")
        .map(guardLabel)
        .filter((part) => part !== ""),
      ...(t.history ? ["by history"] : []),
    ].join(", "),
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

  const declare = (path: string, depth: number): Array<string> => {
    const children = machine.states.filter((s) => s.parent === path);
    const subroutines = machine.fragments.filter((f) => f.at === path && f.kind === "subroutine");
    const state = machine.states.find((s) => s.path === path);
    const head = `${indent(depth)}state "${path}" as ${idOf(path)}`;

    if (children.length === 0 && subroutines.length === 0) return [head];

    const first = state?.default ?? children[0]?.path;

    return [
      `${head} {`,
      ...(children.length === 0
        ? subroutines.flatMap((f) => {
            const id = fragmentIds.get(`${f.at}.${f.name}`) ?? plainId(f.name);

            return [`${indent(depth + 1)}state "${f.id}" as ${id}`, `${indent(depth + 1)}[*] --> ${id}`];
          })
        : [
            ...(first === undefined ? [] : [`${indent(depth + 1)}[*] --> ${idOf(first)}`]),
            ...children.flatMap((child) => declare(child.path, depth + 1)),
          ]),
      `${indent(depth)}}`,
    ];
  };

  const tops = machine.states.filter((s) => s.parent === null);

  const arrows = machine.transitions.flatMap((t) => {
    if (t.target === null) return [];

    const target = idOf(t.target);
    const label = edgeLabel(t);

    const froms =
      t.from === ""
        ? tops.filter((s) => !s.terminal && s.path !== t.target).map((s) => s.path)
        : [t.from];

    return froms.map((from) => `${indent(1)}${idOf(from)} --> ${target} : ${label}`);
  });

  const notes = machine.states.flatMap((state) => {
    const traits = machine.fragments.filter((f) => f.at === state.path && f.kind === "trait");
    const own = machine.transitions.filter((t) => t.from === state.path);

    const lines = [
      ...traits.map((f) => `trait ${f.name} is ${f.id}`),
      ...own.flatMap((t) => (t.raises.length === 0 ? [] : [`${t.event} raises ${t.raises.join(", ")}`])),
      ...own.flatMap((t) =>
        t.sends === 0 ? [] : [`${t.event} sends ${t.sends}, each target chosen at run time`],
      ),
    ];

    return lines.length === 0
      ? []
      : [
          `${indent(1)}note right of ${idOf(state.path)}`,
          ...lines.map((line) => `${indent(2)}${plain(line)}`),
          `${indent(1)}end note`,
        ];
  });

  return [
    "stateDiagram-v2",
    `${indent(1)}[*] --> ${idOf(machine.initial)}`,
    ...tops.flatMap((s) => declare(s.path, 1)),
    ...arrows,
    ...machine.states.flatMap((s) => (s.terminal ? [`${indent(1)}${idOf(s.path)} --> [*]`] : [])),
    ...notes,
  ];
};

const domainOf = (id: string) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : id);

const statesLabel = (machine: MachineModel) => {
  const tops = machine.states.filter((s) => s.parent === null).map((s) => s.path);

  return tops.length <= 3 ? tops.join(", ") : `${tops[0] ?? ""} ... ${tops.at(-1) ?? ""}`;
};

/**
 * An app as a Mermaid flowchart: its machines grouped by the domain their ids start with, its
 * operation contracts, a dotted arrow from each context provider to its reader, a thick arrow for
 * each send whose target the source names, and a plain arrow from each machine to the contracts
 * it commits or reads.
 */
export const flowchart = (model: Model) => {
  const contracts = [...new Set(model.operations.map((o) => o.contract))];
  const machineIds = model.machines.map((m) => m.id);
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

  const sends = model.sends.flatMap((s) => {
    const target = machineIds.find((id) => s.note?.startsWith(`${id} `) === true);

    return target === undefined
      ? [`${indent(1)}%% ${plain(`${s.from} ${s.event} sends ${s.count}, a target chosen at run time`)}`]
      : [
          `${indent(1)}${idOf(s.from)} == "${plain(`sends ${s.note?.slice(target.length + 1) ?? ""}`)}" ==> ${idOf(target)}`,
        ];
  });

  const uses = model.operations.map((o) =>
    o.verb === "write"
      ? `${indent(1)}${idOf(o.machine)} -- "${plain(`commits ${o.name}`)}" --> ${idOf(`op ${o.contract}`)}`
      : `${indent(1)}${idOf(`op ${o.contract}`)} -- "${plain(`${o.verb === "stream" ? "streams" : "reads"} ${o.name}`)}" --> ${idOf(o.machine)}`,
  );

  return [
    "flowchart LR",
    ...domains.flatMap((domain) => [
      `${indent(1)}subgraph ${groups.get(domain) ?? plainId(domain)}`,
      ...model.machines
        .filter((m) => domainOf(m.id) === domain)
        .map((m) => `${indent(2)}${idOf(m.id)}["${m.id}<br/>${plain(statesLabel(m))}"]`),
      `${indent(1)}end`,
    ]),
    ...(contracts.length === 0
      ? []
      : [
          `${indent(1)}subgraph ${groups.get("Operations") ?? "Operations"}`,
          ...contracts.map((c) => `${indent(2)}${idOf(`op ${c}`)}[["${c}"]]`),
          `${indent(1)}end`,
        ]),
    ...reads,
    ...sends,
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
