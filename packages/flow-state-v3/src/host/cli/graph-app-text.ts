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
import { eventsText, joined, listed, only, titled, verbOf, warningLines } from "./graph-parts.ts";

type MachineModel = Model["machines"][number];

type Fragment = MachineModel["fragments"][number];

const entryName = (model: Model, id: string) => model.entries.find((e) => e.id === id)?.name ?? id;

const eachText = (f: Fragment) => {
  if (f.each === null) return "";

  return `each of ${f.each.of}${f.each.max === null ? "" : `, max ${f.each.max}`}`;
};

const machineRows = (model: Model) => {
  const width = Math.max(0, ...model.machines.map((m) => widthOf(m.id))) + 2;

  return model.machines.map(
    (m) =>
      [
        entryName(model, m.id),
        joined([
          `${m.id.padEnd(width)}${m.persisted ? "persisted" : "not persisted"}`,
          counted(m.states.length, "state"),
          eventsText(m),
          listed("timers", [...new Set(m.schedules.map((s) => s.name))]),
        ]),
      ] as const,
  );
};

const readRows = (model: Model) => {
  const reads = model.machines.flatMap((m) => m.contextReads.map((c) => ({ m, c })));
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

const fragmentRows = (model: Model) =>
  model.machines.flatMap((m) =>
    m.fragments.map(
      (f) =>
        [
          entryName(model, m.id),
          joined([
            `${f.name} ${f.id} (${f.kind})`,
            f.at === "" ? "at the root" : `at ${f.at}`,
            eachText(f),
            f.kind === "subroutine" ? listed("exits", f.exits) : "",
            listed("callback", f.callbacks),
            listed("fills guard", f.guards),
          ]),
        ] as const,
    ),
  );

const operationRows = (model: Model) =>
  [...new Set(model.operations.map((o) => o.contract))].map((contract) => {
    const users = model.operations.filter((o) => o.contract === contract);
    const machines = new Set(users.map((o) => o.machine));

    return [
      contract,
      joined([
        `${verbOf(users[0]?.verb ?? "")} ${users.map((o) => `${entryName(model, o.machine)}.${o.name}`).join(", ")}`,
        machines.size > 1 ? `shared by ${machines.size} machines` : "",
      ]),
    ] as const;
  });

const sendLines = (model: Model) => {
  const sends = model.sends.map(
    (s) => `${s.from} ${s.event} has ${s.count}${s.note === null ? "" : ` (${s.note})`}`,
  );

  const lines = wrapWords(
    `sends: ${sends.join("; ")}; a target is chosen when a turn runs, so no edge`,
    WIDTH - 2,
  ).map((line, i) => (i === 0 ? line : `  ${line}`));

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
  const reads = model.machines.reduce((n, m) => n + m.contextReads.length, 0);
  const contracts = new Set(model.operations.map((o) => o.contract)).size;
  const warnings = model.warnings;

  return [
    sectionHeader(
      `app ${escaped(model.appId)}`,
      joined([
        `${counted(model.machines.length, "machine")} (${model.entries.length - lazy} eager, ${lazy} lazy)`,
        counted(fragments, "fragment"),
      ]),
      paint,
    ),
    "",
    ...titled("machines", machineRows(model), paint),
    ...spaced(
      titled(
        "context reads (slot <- provider, the fields it reads, the event a change raises)",
        readRows(model),
        paint,
      ),
    ),
    ...spaced(titled("fragments placed", fragmentRows(model), paint)),
    ...spaced(
      titled("operations (contract, then who commits or reads it)", operationRows(model), paint),
    ),
    ...sendLines(model),
    "",
    ...footer(
      warnings.length === 0 ? "ok" : "warn",
      joined([
        escaped(model.appId),
        counted(model.machines.length, "machine"),
        counted(fragments, "fragment"),
        counted(reads, "context read"),
        counted(contracts, "operation"),
        counted(warnings.length, "warning"),
      ]),
      paint,
    ),
    ...warningLines(warnings),
  ];
};
