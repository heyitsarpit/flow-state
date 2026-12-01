import { Duration, Option, Schema } from "effect";
import { actorRef, definition, deny, Flow, machine, type TimerView } from "flow-state";
import type { CodeLine } from "./diagram-kit";

export type ScheduleMode = "debounce" | "cooldown";

export type PillRun = {
  readonly id: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly status: "armed" | "restarted" | "settled";
};

export const DEBOUNCE_WINDOW_MS = 1200;
export const COOLDOWN_WINDOW_MS = 3000;

export const Debounce = definition({
  id: "DocsDemo/Debounce",
  states: ["EDITING"],
  events: { Input: { value: Schema.String }, Reset: {} },
  internalEvents: { Settle: {} },
  memory: { draft: Flow.initial(Schema.String, ""), value: Flow.initial(Schema.String, "") },
  schedules: { wait: { restartOn: Schema.String } },
});

export const DebounceMachine = machine(Debounce, ({ S, E }) => ({
  default: S.EDITING,
  states: {
    EDITING: {
      schedules: {
        wait: {
          schedule: Duration.millis(DEBOUNCE_WINDOW_MS),
          restartOn: ({ memory }) => memory.draft,
          send: E.Settle,
        },
      },
      on: {
        Input: { updateMemory: ({ event }) => ({ draft: event.value }) },
        Settle: { updateMemory: ({ memory }) => ({ value: memory.draft }) },
        Reset: { updateMemory: () => ({ draft: "", value: "" }) },
      },
    },
  },
}));

export const RetryCooldown = definition({
  id: "DocsDemo/RetryCooldown",
  states: ["READY", "SENDING"],
  events: { Failed: {}, Retry: {}, Reset: {} },
  internalEvents: { Cooled: {} },
  memory: {
    cooling: Flow.initial(Schema.Boolean, false),
    attempts: Flow.initial(Schema.Number, 0),
  },
  schedules: { cooldown: {} },
});

export const RetryCooldownMachine = machine(RetryCooldown, ({ S, E }) => ({
  default: S.READY,
  on: {
    Failed: { target: S.READY, updateMemory: () => ({ cooling: true }) },
    Cooled: { updateMemory: () => ({ cooling: false }) },
    Reset: { target: S.READY, updateMemory: () => ({ cooling: false, attempts: 0 }) },
  },
  states: {
    READY: {
      schedules: {
        cooldown: {
          schedule: Duration.millis(COOLDOWN_WINDOW_MS),
          armOn: [E.Failed],
          send: E.Cooled,
        },
      },
      on: {
        Retry: {
          guard: [({ memory }) => !memory.cooling || deny("CoolingDown")],
          target: S.SENDING,
          updateMemory: ({ memory }) => ({ attempts: memory.attempts + 1 }),
        },
      },
    },
    SENDING: {
      schedules: {
        cooldown: {
          schedule: Duration.millis(COOLDOWN_WINDOW_MS),
          armOn: [E.Failed],
          send: E.Cooled,
        },
      },
    },
  },
}));

export const debounceRef = actorRef(DebounceMachine, "debounce");
export const cooldownRef = actorRef(RetryCooldownMachine, "cooldown");

export const DEBOUNCE_CODE: ReadonlyArray<CodeLine> = [
  { id: "head", code: "schedules: { wait: {" },
  {
    id: "dur",
    code: "  schedule: Duration.millis(1200),",
    tone: "mark",
    note: "active countdown",
  },
  {
    id: "restart",
    code: "  restartOn: ({ memory }) => memory.draft,",
    tone: "warn",
    note: "slid 1200ms window forward",
  },
  {
    id: "send",
    code: "  send: E.Settle, // Settle: value = memory.draft",
    tone: "ok",
    note: "settled on Runtime clock",
  },
];

export const COOLDOWN_CODE: ReadonlyArray<CodeLine> = [
  { id: "head", code: "schedules: { cooldown: {" },
  {
    id: "arm",
    code: "  schedule: Duration.millis(3000), armOn: [E.Failed], send: E.Cooled,",
    tone: "warn",
    note: "arms only on Failed()",
  },
  {
    id: "guard",
    code: '  Retry: { guard: [({ memory }) => !memory.cooling || deny("CoolingDown")],',
    tone: "err",
    note: 'refused: deny("CoolingDown")',
  },
  {
    id: "ok",
    code: "    target: S.SENDING, updateMemory: ({ memory }) => ({ attempts: memory.attempts + 1 }) }",
    tone: "ok",
    note: "guard passed after cooldown",
  },
];

export const dueAtOf = (timerOption: Option.Option<TimerView>) =>
  Option.match(timerOption, {
    onNone: () => undefined,
    onSome: (timer) => ("dueAt" in timer ? timer.dueAt : undefined),
  });

export const maxTimelineOf = (runs: ReadonlyArray<PillRun>, mode: ScheduleMode) => {
  const base = mode === "debounce" ? 3000 : 4500;

  return runs.reduce((acc, run) => Math.max(acc, run.endMs + 300), base);
};

export const debounceCardStatus = (isArmed: boolean, hasRestarted: boolean, value: string) => {
  if (isArmed) return hasRestarted ? ("warn" as const) : ("running" as const);

  if (value !== "") return "done" as const;

  return "idle" as const;
};

export const debounceSummary = (isArmed: boolean, leftMs: number, value: string) => {
  if (isArmed)
    return `1200ms wait armed (${leftMs}ms left) — sending Input() again slides dueAt forward.`;

  if (value !== "")
    return `Timer fired E.Settle on the Runtime clock → value settled to "${value}".`;

  return "Send Input() to arm a real 1200ms restartOn schedule on Flow State's clock.";
};

export const debounceCodeLines = (isArmed: boolean, hasRestarted: boolean, value: string) => {
  if (isArmed) return hasRestarted ? ["dur", "restart"] : ["dur"];

  if (value !== "") return ["send"];

  return ["head"];
};

export const cooldownCardStatus = (cooling: boolean, hasDenied: boolean, state: string) => {
  if (hasDenied && cooling) return "err" as const;

  if (cooling) return "warn" as const;

  if (state === "SENDING") return "done" as const;

  return "idle" as const;
};

export const cooldownSummary = (cooling: boolean, leftMs: number, state: string) => {
  if (cooling)
    return `Cooldown active (${leftMs}ms left) — Retry() is blocked by deny("CoolingDown").`;

  if (state === "SENDING") return "Cooldown finished and Retry() guard passed → SENDING.";

  return "Send Failed() to arm the 3000ms armOn cooldown schedule, then test Retry().";
};

export const cooldownCodeLines = (cooling: boolean, hasDenied: boolean, state: string) => {
  if (hasDenied && cooling) return ["guard"];

  if (cooling) return ["arm"];

  if (state === "SENDING") return ["ok"];

  return ["head"];
};
