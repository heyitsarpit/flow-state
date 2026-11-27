import { Duration, Predicate, Schedule, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { type BodyTokens, definition, machine, type Machine } from "../../src/index.ts";

const TimedClean = definition({
  id: "types/schedules-metadata/TimedClean",
  states: [{ OUTER: ["IDLE", { INNER: ["DEEP"] }] }],
  events: {},
  internalEvents: {
    Spaced: { name: Schema.String, count: Schema.Number },
    Backed: { name: Schema.String, wait: Schema.DurationFromMillis },
    Custom: { tag: Schema.String },
    Once: { name: Schema.String },
    ByKey: { id: Schema.String, n: Schema.Number },
  },
  schedules: {
    spaced: {},
    backed: {},
    custom: {},
    once: {},
    byKey: { key: { id: Schema.String } },
  },
});

const mkTimedMachine = ({ S, E }: BodyTokens<typeof TimedClean>) =>
  machine(TimedClean, () => ({
    default: S.OUTER,
    states: {
      OUTER: {
        default: S.OUTER.IDLE,
        schedules: {
          spaced: {
            schedule: Schedule.spaced("1 second"),
            send: E.Spaced.from(({ attempt }) => ({ name: "spaced", count: attempt })),
          },
        },
      },
    },
  }));

describe("Machines O5, Schedules R8: ScheduleMetadata names the schedule and keeps output unknown (Types Q10/Q11)", () => {
  it("infers literal schedule name, keyed schedules, and computed schedules with zero annotations", () => {
    expectTypeOf(mkTimedMachine).returns.toEqualTypeOf<Machine<typeof TimedClean, never, true>>();

    expectTypeOf(
      machine(TimedClean, ({ S, E }) => ({
        default: S.OUTER,
        states: {
          OUTER: {
            default: S.OUTER.IDLE,
            schedules: {
              spaced: {
                schedule: () => Schedule.spaced("1 second"),
                send: E.Spaced.from(({ attempt, firedAt }) => {
                  expectTypeOf(attempt).toEqualTypeOf<number>();
                  expectTypeOf(firedAt).toEqualTypeOf<number>();

                  return { name: "spaced", count: attempt };
                }),
              },
              backed: {
                schedule: Schedule.exponential("500 millis"),
                send: E.Backed.from(({ attempt }) => ({
                  name: "backed",
                  wait: Duration.millis(attempt),
                })),
              },
              custom: {
                schedule: Schedule.recurs(3),
                send: E.Custom.from(({ attempt }) => ({ tag: `t-${attempt}` })),
              },
              once: {
                schedule: "1 second",
                send: E.Once.from(({ attempt }) => ({ name: `a-${attempt}` })),
              },
              byKey: {
                keys: () => [{ id: "k1" }],
                schedule: Schedule.spaced("1 second"),
                send: E.ByKey.from(({ key, attempt }) => ({ id: key.id, n: attempt })),
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof TimedClean, never, true>>();

    const computedMeta = machine(TimedClean, ({ S, E }) => ({
      default: S.OUTER,
      states: {
        OUTER: {
          default: S.OUTER.IDLE,
          schedules: {
            spaced: {
              schedule: () => Schedule.spaced("1 second"),
              send: E.Spaced.from(({ name, output, attempt }) => {
                expectTypeOf(name).toEqualTypeOf<"spaced">();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return { name, count: attempt };
              }),
            },
          },
        },
      },
    }));

    expectTypeOf(computedMeta).toEqualTypeOf<Machine<typeof TimedClean, never, true>>();

    machine(TimedClean, ({ S, E }) => ({
      default: S.OUTER,
      states: {
        OUTER: {
          default: S.OUTER.IDLE,
          schedules: {
            spaced: {
              schedule: Schedule.spaced("1 second"),
              send: E.Spaced.from(({ name, output, attempt }) => {
                expectTypeOf(name).toEqualTypeOf<"spaced">();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return { name, count: Predicate.isNumber(output) ? output : attempt };
              }),
            },
            backed: {
              schedule: Schedule.exponential("500 millis"),
              send: E.Backed.from(({ name, output, attempt }) => {
                expectTypeOf(name).toEqualTypeOf<"backed">();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return {
                  name,
                  wait: Duration.isDuration(output) ? output : Duration.millis(attempt),
                };
              }),
            },
            custom: {
              schedule: Schedule.recurs(3).pipe(
                Schedule.map((n) => (Predicate.isNumber(n) ? "tick" : "done")),
              ),
              send: E.Custom.from(({ name, output }) => {
                expectTypeOf(name).toEqualTypeOf<"custom">();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return { tag: Predicate.isString(output) ? output : name };
              }),
            },
            once: {
              schedule: "2 seconds",
              send: E.Once.from(({ name, output }) => {
                expectTypeOf(name).toEqualTypeOf<"once">();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return { name };
              }),
            },
            byKey: {
              keys: () => [{ id: "k1" }],
              schedule: Schedule.spaced("1 second"),
              send: E.ByKey.from(({ name, output, key, attempt }) => {
                expectTypeOf(name).toEqualTypeOf<"byKey">();
                expectTypeOf(key).toEqualTypeOf<{ readonly id: string }>();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();

                return { id: key.id, n: Predicate.isNumber(output) ? output : attempt };
              }),
            },
          },
        },
      },
    }));
  });

  it("refuses wrong literal schedule name and unnarrowed method calls on metadata output", () => {
    expectTypeOf(
      machine(TimedClean, ({ S, E }) => ({
        default: S.OUTER,
        states: {
          OUTER: {
            default: S.OUTER.IDLE,
            schedules: {
              spaced: {
                schedule: Schedule.spaced("1 second"),
                send: E.Spaced.from(({ attempt }) => ({ name: "spaced", count: attempt })),
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof TimedClean, never, true>>();

    const NamedCheck = definition({
      id: "types/schedules-metadata/NamedCheck",
      states: ["READY"],
      events: {},
      internalEvents: {
        Exact: { name: Schema.Literal("spaced"), count: Schema.Number },
        Wrong: { name: Schema.Literal("other"), count: Schema.Number },
      },
      schedules: { spaced: {} },
    });

    expectTypeOf(
      machine(NamedCheck, ({ S, E }) => ({
        default: S.READY,
        states: {
          READY: {
            schedules: {
              spaced: {
                schedule: Schedule.spaced("1 second"),
                send: E.Exact.from(({ name, attempt }) => ({ name, count: attempt })),
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof NamedCheck, never, true>>();

    machine(NamedCheck, ({ S, E }) => ({
      default: S.READY,
      states: {
        READY: {
          schedules: {
            spaced: {
              schedule: Schedule.spaced("1 second"),
              // @ts-expect-error Schedules R8: schedule name "spaced" is not assignable to "other"
              send: E.Wrong.from(({ name, attempt }) => ({ name, count: attempt })),
            },
          },
        },
      },
    }));

    machine(TimedClean, ({ S, E }) => ({
      default: S.OUTER,
      states: {
        OUTER: {
          default: S.OUTER.IDLE,
          schedules: {
            spaced: {
              schedule: Schedule.spaced("1 second"),
              send: E.Spaced.from(({ attempt, output }) => {
                expectTypeOf(attempt).toEqualTypeOf<number>();
                // FLOW_STATE_ALLOW_UNKNOWN: @spec.Types.Q11 keeps metadata output unknown
                expectTypeOf(output).toEqualTypeOf<unknown>();
                // @ts-expect-error Schedules R8: Schedule.spaced output is unnarrowed unknown
                expectTypeOf(output.toUpperCase()).toEqualTypeOf<string>();

                return { name: "spaced", count: attempt };
              }),
            },
            backed: {
              schedule: Schedule.exponential("500 millis"),
              send: E.Backed.from(({ attempt, output }) => {
                // @ts-expect-error Schedules R8: Schedule.exponential output is Duration, never number
                expectTypeOf(output.toFixed()).toEqualTypeOf<string>();

                return { name: "backed", wait: Duration.millis(attempt) };
              }),
            },
            once: {
              schedule: "1 second",
              send: E.Once.from(({ output }) => {
                // @ts-expect-error Schedules R8: one-shot duration schedule output is undefined, never string
                expectTypeOf(output.toUpperCase()).toEqualTypeOf<string>();

                return { name: "once" };
              }),
            },
          },
        },
      },
    }));
  });

  it("allows placing one declared schedule in an ancestor state and a descendant state", () => {
    expectTypeOf(
      machine(TimedClean, ({ S, E }) => ({
        default: S.OUTER,
        states: {
          OUTER: {
            default: S.OUTER.INNER,
            schedules: {
              spaced: {
                schedule: Schedule.spaced("2 seconds"),
                send: E.Spaced.from(({ attempt }) => ({ name: "spaced", count: attempt })),
              },
            },
            states: {
              IDLE: {},
              INNER: {
                default: S.OUTER.INNER.DEEP,
                schedules: {
                  spaced: {
                    schedule: Schedule.spaced("500 millis"),
                    send: E.Spaced.from(({ attempt }) => ({ name: "spaced", count: attempt })),
                  },
                },
                states: {
                  DEEP: {
                    schedules: {
                      spaced: {
                        schedule: Schedule.spaced("250 millis"),
                        send: E.Spaced.from(({ attempt }) => ({ name: "spaced", count: attempt })),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof TimedClean, never, true>>();
  });
});
