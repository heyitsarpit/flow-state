import { CATALOG, type Code, MESSAGES } from "../../error.ts";
import { CheckReason, severityOf, SilenceableReason } from "../../core/checks.ts";
import { escaped } from "../../render.ts";
import type { Model } from "../inspect-model.ts";
import {
  counted,
  footer,
  type Paint,
  present,
  railList,
  sectionHeader,
  WIDTH,
  widthOf,
  wrapWords,
} from "../text-layout.ts";
import { alternativeText, only, packed } from "./graph-parts.ts";

type MachineModel = Model["machines"][number];

type Transition = MachineModel["transitions"][number];

// Rows whose first column is padded to one width, their text packed into lines that each name
// the row again, so every line carries the fact it is about.
const aligned = (rows: ReadonlyArray<readonly [string, string]>) => {
  const width = Math.max(0, ...rows.map(([name]) => widthOf(name))) + 2;

  const room = WIDTH - 5 - width;

  return rows.map(([name, text]) => {
    if (text === "") return [name];

    // A part too wide to sit beside the name, such as a long place, takes a line of its own under
    // the rail, indented, and cut only if it is wider than that line too.
    const [first = "", ...rest] = packed(
      text.split(" · ").filter((part) => widthOf(part) <= room),
      room,
    );

    const loose = text.split(" · ").filter((part) => widthOf(part) > room);

    return [
      ...[first, ...rest].map((part) => `${name.padEnd(width)}${part}`),
      ...loose.flatMap((part) => packed([part], WIDTH - 9).map((line) => `    ${line}`)),
    ];
  });
};

// Items on the rail, each item's later lines under it, the rail running down all but the last.
const railed = (items: ReadonlyArray<ReadonlyArray<string>>, paint: Paint) =>
  items.flatMap((item, i) => {
    const last = i === items.length - 1;
    const [first = "", ...rest] = item;

    return [
      ...railList(last ? [first] : [first, ""], paint).slice(0, 1),
      ...rest.map((line) => `${last ? "     " : `${paint.dim("  │")} `}${line}`),
    ];
  });

// Items on the rail, each wrapped at the layout's width under its own start.
const wrappedRail = (items: ReadonlyArray<string>, paint: Paint) =>
  railed(
    items.map((item) => wrapWords(item, WIDTH - 5)),
    paint,
  );

const section = (title: string, rows: ReadonlyArray<readonly [string, string]>, paint: Paint) =>
  rows.length === 0 ? [] : ["", paint.bold(title), ...railed(aligned(rows), paint)];

const joined = (parts: ReadonlyArray<string>) => present(parts).join(" · ");

const listed = (label: string, items: ReadonlyArray<string>) =>
  items.length === 0 ? "" : `${label} ${items.join(", ")}`;

// A machine's declared rules: invariants, turns, then its terminals.
const rulesLines = (machine: MachineModel, paint: Paint) => {
  const { invariants, turns, terminals } = machine.rules;
  const id = escaped(machine.id);

  if (invariants.length === 0 && turns.length === 0 && terminals.length === 0)
    return [
      sectionHeader(id, "0 rules", paint),
      ...railList(["no invariants, turn rules, or terminals declared"], paint),
    ];

  const rows = [
    ...invariants.map((rule) => ({
      kind: "invariant",
      name: rule.name,
      scope: rule.state === null ? "" : `in ${rule.state}`,
    })),
    ...turns.map((rule) => ({
      kind: "turn",
      name: rule.name,
      scope: rule.on === null ? "" : `on ${rule.on}`,
    })),
  ];

  const width = Math.max(0, ...rows.map((row) => row.name.length)) + 2;

  return [
    sectionHeader(
      id,
      [
        counted(invariants.length, "invariant"),
        counted(turns.length, "turn"),
        counted(terminals.length, "terminal"),
      ].join(", "),
      paint,
    ),
    ...railList(
      [
        ...rows.map(
          (row) =>
            `${paint.cyan(row.kind.padEnd(11))}${
              row.scope === ""
                ? paint.bold(row.name)
                : `${paint.bold(row.name.padEnd(width))}${paint.dim(row.scope)}`
            }`,
        ),
        `${paint.cyan((terminals.length === 1 ? "terminal" : "terminals").padEnd(10))}${terminals.length === 0 ? "none" : terminals.join(", ")}`,
      ],
      paint,
    ),
  ];
};

// Each internal event and what sends it: endings, schedules, context and props reactions.
const producersOf = (machine: MachineModel) => [
  ...machine.outcomes.map((o) => ({ event: o.event, by: `${o.operation} ${o.outcome}` })),
  ...machine.schedules.map((s) => ({ event: s.send, by: `schedule ${s.name}` })),
  ...machine.contextReads.flatMap((c) =>
    c.onChange === null ? [] : [{ event: c.onChange, by: `context ${c.slot}` }],
  ),
  ...machine.propReactions.map((r) => ({ event: r.event, by: `props ${r.prop}` })),
];

const heardOf = (machine: MachineModel) =>
  new Set([
    ...machine.transitions.map((t) => t.event),
    ...machine.schedules.flatMap((s) => [...s.armOn, ...s.disarmOn]),
  ]);

/**
 * A machine's facts as `flow explain <machine>` prints them: its rules, then its schedules, emits
 * by the place of each alternative that emits them, props reactions, who sends each internal event
 * and whether a state handles it, and the copy states that skip each raise into a placed fragment.
 */
export const machineExplained = (machine: MachineModel, paint: Paint) => {
  const heard = heardOf(machine);
  const producers = producersOf(machine);

  const internal = machine.events.filter((e) => !e.public).map((e) => e.name);

  const schedules = machine.schedules.map(
    (s) =>
      [
        s.name,
        joined([
          s.state === "" ? "at the root" : `in ${s.state}`,
          `sends ${s.send}`,
          listed("armed on", [...only(s.onEntry, ["entry"]), ...s.armOn]),
          listed("disarmed by", s.disarmOn),
          listed("paused", s.pauseReasons),
          s.key === null
            ? ""
            : listed(
                "key",
                s.key.map((f) => f.name),
              ),
          s.restartOn ? "restartOn" : "",
        ]),
      ] as const,
  );

  const emits = machine.transitions.flatMap((t) =>
    t.emits.map((name) => [name, `at ${t.place}`] as const),
  );

  const props = machine.propReactions.map((r) => [r.prop, `on change -> ${r.event}`] as const);

  const contextEvents = new Set(
    machine.contextReads.flatMap((c) => (c.onChange === null ? [] : [c.onChange])),
  );

  const contextSent = machine.contextReads.flatMap((c) => {
    if (c.onChange === null) return [];

    const event = c.onChange;
    const suffix = heard.has(event) ? "" : " · unhandled: no state handles it";

    return [
      [event, `<- context ${c.slot} (${c.machine} ${c.fields.join(", ")})${suffix}`] as const,
    ];
  });

  const sent = internal
    .filter((event) => !contextEvents.has(event))
    .map((event) => {
      const by = producers.filter((p) => p.event === event).map((p) => p.by);

      return [
        event,
        joined([
          by.length === 0 ? "sent by nothing" : `<- ${by.join(", ")}`,
          heard.has(event) ? "" : "unhandled: no state handles it",
        ]),
      ] as const;
    });

  return [
    ...rulesLines(machine, paint),
    ...section("schedules", schedules, paint),
    ...section("emits", emits, paint),
    ...section("props reactions", props, paint),
    ...section("events raised when another machine's data changes (context)", contextSent, paint),
    ...section("internal events and who sends them", sent, paint),
    "",
    ...footer("ok", `explained ${escaped(machine.id)}`, paint),
  ];
};

const chainOf = (machine: MachineModel, path: string) => {
  const chain: Array<string> = [];

  for (let at: string | null = path; at !== null;) {
    const here: string = at;

    chain.push(here);
    at = machine.states.find((s) => s.path === here)?.parent ?? null;
  }

  return chain;
};

const unseenText = (t: Transition) =>
  joined([
    alternativeText(t),
    t.guards.some((g) => g.kind === "Check" && g.denyCodes.length === 0) ? "deny codes unseen" : "",
  ]);

/**
 * What a state does with an event, as `flow explain <machine> <state> <event>` prints it: the
 * alternatives it would try, in order, from its own level up to the root, each with what decides
 * it, guards never evaluated; or Unhandled there, with the states that handle the event.
 */
export const stateExplained = (
  machine: MachineModel,
  state: string,
  event: string,
  paint: Paint,
) => {
  const levels = [...chainOf(machine, state), ""];

  const tried = levels.flatMap((level) =>
    machine.transitions.filter((t) => t.from === level && t.event === event),
  );

  const handlers = [
    ...new Set(machine.transitions.filter((t) => t.event === event).map((t) => t.from)),
  ];

  const title = `${escaped(machine.id)} · ${state} on ${event}`;

  if (tried.length === 0)
    return [
      sectionHeader(title, "Unhandled", paint),
      ...wrappedRail(
        [
          `Unhandled in ${state}: neither it nor a state above it handles ${event}`,
          ...(handlers.length === 0
            ? [`no state of ${escaped(machine.id)} handles ${event}`]
            : handlers.map((from) => `${event} handled in ${from === "" ? "the root" : from}`)),
        ],
        paint,
      ),
      "",
      ...footer("warn", `explained ${escaped(machine.id)} ${state} ${event}`, paint),
    ];

  return [
    sectionHeader(title, counted(tried.length, "alternative"), paint),
    ...railed(aligned(tried.map((t) => [t.place, unseenText(t)] as const)), paint),
    "",
    ...footer("ok", `explained ${escaped(machine.id)} ${state} ${event}`, paint),
  ];
};

/**
 * Whether an operand names one of the catalog's codes.
 */
export const isCode = (operand: string): operand is Code =>
  Object.keys(CATALOG).some((code) => code === operand);

/**
 * Whether an operand names one of `InvalidConfiguration`'s reasons.
 */
export const isReason = (operand: string): operand is CheckReason =>
  CheckReason.literals.some((reason) => reason === operand);

const silenceable = (reason: string) => SilenceableReason.literals.some((r) => r === reason);

/**
 * A code as `flow explain <code>` prints it: its reasons, one a line, each with its severity.
 */
export const codeExplained = (code: Code, paint: Paint) => {
  const reasons = [...CATALOG[code].reasons];

  return [
    sectionHeader(
      code,
      reasons.length === 0 ? "no reasons" : counted(reasons.length, "reason"),
      paint,
    ),
    ...railed(
      reasons.length === 0
        ? [[`${code} carries no closed reasons`]]
        : aligned(reasons.map((reason) => [reason, severityOf(reason)] as const)),
      paint,
    ),
    "",
    ...footer("ok", `explained ${code}`, paint),
  ];
};

const silenceText = (reason: CheckReason, severity: string) => {
  if (severity === "warning" && silenceable(reason))
    return `silence: flow.config.ts may silence ${reason} per id, { silence: { ${reason}: ["<id>"] } }`;

  return `silence: ${reason} is ${severity === "error" ? "an error" : "a warning"} a config may not silence`;
};

/**
 * A check's reason as `flow explain <reason>` prints it: its severity, what it finds, how to
 * comply, and whether a config may silence it.
 */
export const reasonExplained = (reason: CheckReason, paint: Paint) => {
  // A reason's wording names what it is about; `<id>` stands for the id a finding names.
  const message = MESSAGES.InvalidConfiguration(["<id>"], { reason });
  const severity = severityOf(reason);

  return [
    sectionHeader(reason, `${severity}, a reason of InvalidConfiguration`, paint),
    ...wrappedRail(
      [`finds: ${message.summary}`, `help: ${message.help}`, silenceText(reason, severity)],
      paint,
    ),
    "",
    ...footer("ok", `explained ${reason}`, paint),
  ];
};

/**
 * The severity table a code's JSON lists: each reason with its severity.
 */
export const reasonRows = (code: Code) =>
  CATALOG[code].reasons.map((reason) => ({ reason, severity: severityOf(reason) }));

/**
 * Whether a config may silence a reason.
 */
export const isSilenceable = silenceable;

/**
 * The alternatives a state tries for an event, from its own level to the root.
 */
export const triedBy = (machine: MachineModel, state: string, event: string) =>
  [...chainOf(machine, state), ""].flatMap((level) =>
    machine.transitions.filter((t) => t.from === level && t.event === event),
  );

/**
 * Whether the event is handled anywhere in the machine, by the states that handle it.
 */
export const handlersOf = (machine: MachineModel, event: string) => [
  ...new Set(machine.transitions.filter((t) => t.event === event).map((t) => t.from)),
];

export { producersOf };
