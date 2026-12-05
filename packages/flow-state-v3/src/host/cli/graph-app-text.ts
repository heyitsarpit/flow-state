import { escaped } from "../../render.ts";
import type { Model } from "../inspect-model.ts";
import {
  counted,
  footer,
  type Paint,
  sectionHeader,
  WIDTH,
  widthOf,
  wrapWords,
} from "../text-layout.ts";
import { joined, listed, only, titled, verbOf, warningLines } from "./graph-parts.ts";

type MachineModel = Model["machines"][number];

type Fragment = MachineModel["fragments"][number];

const entryName = (model: Model, id: string) => model.entries.find((e) => e.id === id)?.name ?? id;

const lifecycleLabel = (machine: MachineModel) => {
  const tops = machine.states.filter((s) => s.parent === null).map((s) => s.path);

  if (tops.length === 0) return "";

  if (tops.length <= 3) return tops.join(", ");

  if (machine.rules.terminals.length > 0)
    return `${tops[0] ?? ""} … ${machine.rules.terminals.at(-1) ?? ""}`;

  return "";
};

const eachText = (f: Fragment) => {
  if (f.each === null) return "";

  return `each of ${f.each.of}${f.each.max === null ? "" : `, max ${f.each.max}`}`;
};

const machineRows = (model: Model) => {
  const lazySet = new Set(model.entries.filter((e) => e.loading === "lazy").map((e) => e.id));

  const sorted = model.machines.toSorted((a, b) =>
    entryName(model, a.id).localeCompare(entryName(model, b.id)),
  );

  const missingLazy = model.entries.filter(
    (e) => e.loading === "lazy" && !model.machines.some((m) => m.id === e.id),
  );

  const allIds = [...sorted.map((m) => m.id), ...missingLazy.map((e) => e.id)];
  const width = Math.max(0, ...allIds.map(widthOf)) + 2;

  return [
    ...sorted.map((m) => {
      const statesSummary = lifecycleLabel(m);
      const stateField = `${counted(m.states.length, "state")}${statesSummary === "" ? "" : ` (${statesSummary})`}`;

      return [
        entryName(model, m.id),
        joined([
          `${m.id.padEnd(width)}${m.persisted ? "persisted" : "not persisted"}`,
          stateField,
          listed("timers", [...new Set(m.schedules.map((s) => s.name))]),
          lazySet.has(m.id) ? "(lazy)" : "",
        ]),
      ] as const;
    }),
    ...missingLazy.map((entry) => [entry.name, `${entry.id.padEnd(width)}(lazy)`] as const),
  ];
};

const readRows = (model: Model) => {
  const reads = model.machines
    .flatMap((m) => m.contextReads.map((c) => ({ m, c })))
    .toSorted(
      (a, b) =>
        entryName(model, a.m.id).localeCompare(entryName(model, b.m.id)) ||
        a.c.slot.localeCompare(b.c.slot),
    );

  const slotWidth = Math.max(0, ...reads.map(({ c }) => widthOf(c.slot)));
  const sources = reads.map(({ c }) => `${c.slot.padEnd(slotWidth)} <- ${c.instance ?? c.machine}`);
  const sourceWidth = Math.max(0, ...sources.map(widthOf)) + 2;
  const fieldWidth = Math.max(0, ...reads.map(({ c }) => widthOf(c.fields.join(", ")))) + 2;

  return reads.map(({ m, c }, i) => {
    const fields = c.fields.join(", ");
    const change = c.onChange === null ? fields : `${fields.padEnd(fieldWidth)}=> ${c.onChange}`;

    return [entryName(model, m.id), `${(sources[i] ?? "").padEnd(sourceWidth)}${change}`] as const;
  });
};

const placedWhereText = (f: Fragment) => {
  if (f.at !== "") return `at ${f.at}`;

  return f.each === null ? "at the root" : "";
};

const fragmentRows = (model: Model) =>
  model.machines.flatMap((m) =>
    m.fragments.map(
      (f) =>
        [
          entryName(model, m.id),
          joined([
            `${f.name} ${f.id} (${f.kind})`,
            placedWhereText(f),
            eachText(f),
            f.kind === "subroutine" ? listed("exits", f.exits) : "",
            listed("callback", f.callbacks),
            listed("fills guard", f.guards),
          ]),
        ] as const,
    ),
  );

const opUserText = (model: Model, op: Model["operations"][number]) => {
  const owner = entryName(model, op.machine);
  const dot = op.name.indexOf(".");

  if (dot >= 0) {
    const slot = op.name.slice(0, dot);

    return `${owner} (its ${slot} fragment)`;
  }

  return `${owner}.${op.name}`;
};

const sharedByText = (owners: ReadonlyArray<string>) => {
  if (owners.length <= 1) return "";

  if (owners.length === 2) return `shared by ${owners[0] ?? ""} and ${owners[1] ?? ""}`;

  return `shared by ${owners.slice(0, -1).join(", ")} and ${owners.at(-1) ?? ""}`;
};

const operationRows = (model: Model) =>
  [...new Set(model.operations.map((o) => o.contract))].map((contract) => {
    const users = model.operations.filter((o) => o.contract === contract);
    const machines = [...new Set(users.map((o) => entryName(model, o.machine)))];
    const verb = verbOf(users[0]?.verb ?? "").padEnd(6);

    const usersText = users.every((u) => !u.name.includes(".") && verbOf(u.verb) !== "stream")
      ? users.map((u) => entryName(model, u.machine)).join(", ")
      : users.map((u) => opUserText(model, u)).join(", ");

    return [contract, joined([`${verb} ${usersText}`, sharedByText(machines)])] as const;
  });

const sendLines = (model: Model) => {
  const sends = model.sends.map((s) => {
    const owner = entryName(model, s.from);
    const named = (s.note ?? "").replace(/^sends /u, "");
    const events = named.split(", ").filter((e) => e !== "");

    const eventText =
      events.length <= 1
        ? events.join("")
        : `${events.slice(0, -1).join(", ")} or ${events.at(-1) ?? ""}`;

    return `${owner} ${s.event} sends ${eventText || `${s.count}`} to a target chosen when it runs`;
  });

  const lines = wrapWords(`sends: ${sends.join("; ")}, so no edge`, WIDTH - 2).map((line, i) =>
    i === 0 ? line : `  ${line}`,
  );

  return only(sends.length > 0, ["", ...lines]);
};

// A section after a blank line, when it has rows.
const spaced = (lines: ReadonlyArray<string>) => only(lines.length > 0, ["", ...lines]);

/**
 * An app of a Model as `flow graph --app <id>` prints it: its machines, the context each reads
 * from which provider, the fragments each places, each operation contract with who commits or
 * reads it, the sends whose targets are chosen at run time, and a footer of counts and the check's
 * warnings.
 */
export const appText = (model: Model, paint: Paint) => {
  const lazy = model.entries.filter((e) => e.loading === "lazy").length;
  const fragments = model.machines.reduce((n, m) => n + m.fragments.length, 0);
  const contracts = new Set(model.operations.map((o) => o.contract)).size;
  const warnings = model.warnings;
  const loadingNote = lazy === 0 ? "" : ` (${model.entries.length - lazy} eager, ${lazy} lazy)`;

  return [
    sectionHeader(
      `app ${escaped(model.appId)}`,
      joined([
        `${counted(model.machines.length, "machine")}${loadingNote}`,
        counted(fragments, "fragment"),
      ]),
      paint,
    ),
    "",
    ...titled("machines", machineRows(model), paint),
    ...spaced(
      titled(
        "reads (a machine reads fields of another; => the event a change raises)",
        readRows(model),
        paint,
      ),
    ),
    ...spaced(titled("fragments placed", fragmentRows(model), paint)),
    ...spaced(titled("operations (who commits or reads each)", operationRows(model), paint)),
    ...sendLines(model),
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(model.appId),
        counted(model.machines.length, "machine"),
        counted(contracts, "operation"),
        counted(warnings.length, "warning"),
      ]),
      paint,
    ),
    ...warningLines(warnings),
  ];
};
