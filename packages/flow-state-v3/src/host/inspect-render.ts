import { Option } from "effect";
import type { Model } from "./inspect-model.ts";
import { modelText } from "./inspect-read.ts";

type MachineModel = Model["machines"][number];

type Transition = MachineModel["transitions"][number];

// A part of a line, when it applies; else nothing.
const shown = (on: boolean, text: string) => (on ? text : "");

// A list as one part, when it has items.
const listed = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? [] : [`${label} ${items.join(", ")}`];

const flag = (on: boolean, text: string) => (on ? [text] : []);

const targetText = (t: Transition) =>
  t.target === null ? "stay" : `-> ${t.target}${shown(t.history, " by history")}`;

const transitionText = (t: Transition) => {
  const parts = [
    targetText(t),
    ...t.guards.map(
      (g) =>
        `guard ${g.kind.toLowerCase()}${shown(g.denyCodes.length > 0, ` denies ${g.denyCodes.join(", ")}`)}`,
    ),
    ...flag(t.updatesMemory, "updates memory"),
    ...listed(
      "commits",
      t.actions.flatMap((a) => (a.operation === null ? [] : [`${a.kind} ${a.operation}`])),
    ),
    ...listed("raises", t.raises),
    ...flag(t.sends > 0, `sends ${String(t.sends)} (targets chosen at run time)`),
    ...listed("emits", t.emits),
  ];

  return `  ${t.from === "" ? "any state" : t.from} ${t.event} (${t.place}): ${parts.join(" · ")}`;
};

const eachText = (f: MachineModel["fragments"][number]) => {
  if (f.each === null) return "";

  return ` · each of ${f.each.of}${f.each.max === null ? "" : `, max ${String(f.each.max)}`}`;
};

const machineText = (machine: MachineModel) => [
  `machine ${machine.id}${machine.persisted ? " · persisted" : ""}`,
  ...machine.states.map(
    (s) =>
      `  state ${s.path}${s.default === null ? "" : ` · default ${s.default}`}${s.terminal ? " · terminal" : ""}`,
  ),
  ...machine.transitions.map(transitionText),
  ...machine.outcomes.map((o) => `  outcome ${o.operation} ${o.outcome} -> ${o.event}`),
  ...machine.schedules.map(
    (s) =>
      `  schedule ${s.name} in ${s.state}${s.key === null ? "" : ` · key ${s.key.map((f) => f.name).join(", ")}`}${s.restartOn ? " · restartOn" : ""}${s.pauseReasons.length === 0 ? "" : ` · paused by ${s.pauseReasons.join(", ")}`}`,
  ),
  ...machine.emits.map((e) => `  emits ${e.name}(${e.fields.map((f) => f.name).join(", ")})`),
  ...machine.contextReads.map(
    (c) =>
      `  context ${c.slot} <- ${c.instance ?? c.machine} ${c.fields.join(", ")}${c.onChange === null ? "" : ` => ${c.onChange}`}`,
  ),
  ...machine.fragments.map(
    (f) => `  slot ${f.name} ${f.kind} ${f.id} at ${f.at === "" ? "the root" : f.at}${eachText(f)}`,
  ),
];

const text = (model: Model) =>
  [
    `app ${model.appId} · ${model.appFingerprint}`,
    ...model.entries.map((e) => `entry ${e.name} ${e.id} ${e.loading}`),
    ...model.machines.flatMap(machineText),
    ...model.operations.map(
      (o) =>
        `operation ${o.machine} ${o.name} ${o.verb} ${o.contract}${o.keyFields.length === 0 ? "" : ` · key ${o.keyFields.join(", ")}`}${o.concurrency === "" ? "" : ` · ${o.concurrency}`}`,
    ),
    ...model.domains.map(
      (d) => `domain ${d.id} keeps ${d.entity} with the fields ${d.fields.join(", ")}`,
    ),
    ...model.sends.map(
      (s) => `sends ${s.from} ${s.event} (${s.place}): ${s.note ?? `${String(s.count)} sends`}`,
    ),
    ...model.warnings.map((w) => `warning ${w.code} ${w.subjects.join(", ")}`),
    "",
  ].join("\n");

// A Mermaid node id: the text with every character outside letters and digits replaced.
const nodeId = (text: string) => text.replaceAll(/[^A-Za-z0-9]/gu, "_");

const stateName = (path: string) => nodeId(path === "" ? "root" : path);

const edgeOf = (t: Transition) => {
  if (t.target === null) return [];

  const from = t.from === "" ? "[*]" : stateName(t.from);

  return [`    ${from} --> ${stateName(t.target)} : ${t.event}${shown(t.history, ", by history")}`];
};

const diagram = (machine: MachineModel) => {
  const top = machine.states.find((s) => s.parent === null);

  return [
    "stateDiagram-v2",
    `    %% ${machine.id}`,
    ...Option.toArray(Option.fromUndefinedOr(top)).map((s) => `    [*] --> ${stateName(s.path)}`),
    ...machine.transitions.flatMap(edgeOf),
    ...machine.states.flatMap((s) => (s.terminal ? [`    ${stateName(s.path)} --> [*]`] : [])),
  ];
};

const flowchart = (model: Model) => [
  "flowchart LR",
  ...model.machines.map((m) => `    ${nodeId(m.id)}["${m.id}"]`),
  ...model.machines.flatMap((m) =>
    m.contextReads.map(
      (c) =>
        `    ${nodeId(c.machine)} -. "context ${c.slot}: ${c.fields.join(", ")}" .-> ${nodeId(m.id)}`,
    ),
  ),
  ...model.sends.map(
    (s) =>
      `    ${nodeId(s.from)} == "${s.event}: ${s.note ?? `sends ${String(s.count)}`}" ==> ${nodeId(s.from)}_targets(("chosen when the turn runs"))`,
  ),
];

const mermaid = (model: Model) =>
  [...model.machines.flatMap(diagram), ...flowchart(model), ""].join("\n");

/**
 * A Model printed as text, its canonical JSON or Mermaid.
 */
export const renderModel = (model: Model, format: "text" | "json" | "mermaid") => {
  switch (format) {
    case "text":
      return text(model);
    case "json":
      return modelText(model);
    case "mermaid":
      return mermaid(model);
  }
};
