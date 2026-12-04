import { Duration, Option, Schema } from "effect";
import { actorRef, definition, Flow, machine, type TimerView } from "flow-state";

export const DEBOUNCE_WINDOW_MS = 300;

export const Debounce = definition({
  id: "DocsCard/Debounce",
  states: ["EDITING"],
  events: { Press: {}, Reset: {} },
  internalEvents: { Settle: {} },
  memory: {
    presses: Flow.initial(Schema.Number, 0),
    settledCount: Flow.initial(Schema.Number, 0),
  },
  schedules: { wait: { restartOn: Schema.Number } },
});

export const DebounceMachine = machine(Debounce, ({ S, E }) => ({
  default: S.EDITING,
  states: {
    EDITING: {
      schedules: {
        wait: {
          schedule: Duration.millis(DEBOUNCE_WINDOW_MS),
          restartOn: ({ memory }) => memory.presses,
          send: E.Settle,
        },
      },
      on: {
        Press: { updateMemory: ({ memory }) => ({ presses: memory.presses + 1 }) },
        Settle: { updateMemory: ({ memory }) => ({ settledCount: memory.presses }) },
        Reset: { updateMemory: () => ({ presses: 0, settledCount: 0 }) },
      },
    },
  },
}));

export const debounceRef = actorRef(DebounceMachine, "debounce");

export const dueAtOf = (timerOption: Option.Option<TimerView>) =>
  Option.match(timerOption, {
    onNone: () => undefined,
    onSome: (timer) => ("dueAt" in timer ? timer.dueAt : undefined),
  });
