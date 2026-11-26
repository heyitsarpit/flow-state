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
    Keyed: { id: Schema.String, n: Schema.Number },
  },
  schedules: {
    spaced: {},
    backed: {},
    custom: {},
    once: {},
    keyed: { key: { id: Schema.String } },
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

describe("Machines O5, Schedules R8: ScheduleMetadata names the schedule and types output from Schedule", () => {
  it("infers literal schedule name, keyed schedules, computed schedules, and Effect Schedule output with zero annotations", () => {
    expectTypeOf(mkTimedMachine).returns.toEqualTypeOf<Machine<typeof TimedClean>>();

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
              keyed: {
                keys: () => [{ id: "k1" }],
                schedule: Schedule.spaced("1 second"),
                send: E.Keyed.from(({ key, attempt }) => ({ id: key.id, n: attempt })),
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof TimedClean>>();

    const computedMeta = machine(TimedClean, ({ S, E }) => ({
      default: S.OUTER,
      states: {
        OUTER: {
          default: S.OUTER.IDLE,
          schedules: {
            spaced: {
              schedule: () => Schedule.spaced("1 second"),
              // @ts-expect-error Schedules R8: computed schedule carries ScheduleMetadata name & output; delete when built
              send: E.Spaced.from(({ name, output, attempt }) => {
                expectTypeOf(name).toEqualTypeOf<"spaced">();
                // @ts-expect-error Schedules R8: computed schedule output types from Schedule; delete when built
                expectTypeOf(output).toEqualTypeOf<number>();

                return { name, count: attempt };
              }),
            },
          },
        },
      },
    }));

    expectTypeOf(computedMeta).toEqualTypeOf<Machine<typeof TimedClean>>();

    machine(TimedClean, ({ S, E }) => ({
      default: S.OUTER,
      states: {
        OUTER: {
          default: S.OUTER.IDLE,
          schedules: {
            spaced: {
              schedule: Schedule.spaced("1 second"),
              // @ts-expect-error Schedules R8: builds ScheduleMetadata; delete when built
              send: E.Spaced.from(({ name, output }) => {
                expectTypeOf(name).toEqualTypeOf<"spaced">();
                // @ts-expect-error Schedules R8: builds ScheduleMetadataOutput; delete when built
                expectTypeOf(output).toEqualTypeOf<number>();

                return { name, count: output };
              }),
            },
            backed: {
              schedule: Schedule.exponential("500 millis"),
              // @ts-expect-error Schedules R8: builds ScheduleMetadata; delete when built
              send: E.Backed.from(({ name, output }) => {
                expectTypeOf(name).toEqualTypeOf<"backed">();
                // @ts-expect-error Schedules R8: builds ScheduleMetadataOutput; delete when built
                expectTypeOf(output).toEqualTypeOf<Duration.Duration>();

                return { name, wait: output };
              }),
            },
            custom: {
              schedule: Schedule.recurs(3).pipe(
                Schedule.map((n) => (Predicate.isNumber(n) ? "tick" : "done")),
              ),
              // @ts-expect-error Schedules R8: builds ScheduleMetadata; delete when built
              send: E.Custom.from(({ output }) => {
                // @ts-expect-error Schedules R8: builds ScheduleMetadataOutput; delete when built
                expectTypeOf(output).toEqualTypeOf<"tick" | "done">();

                return { tag: output };
              }),
            },
            once: {
              schedule: "2 seconds",
              // @ts-expect-error Schedules R8: builds ScheduleMetadata; delete when built
              send: E.Once.from(({ name, output }) => {
                expectTypeOf(name).toEqualTypeOf<"once">();
                // @ts-expect-error Schedules R8: builds ScheduleMetadataOutput; delete when built
                expectTypeOf(output).toEqualTypeOf<undefined>();

                return { name };
              }),
            },
            keyed: {
              keys: () => [{ id: "k1" }],
              schedule: Schedule.spaced("1 second"),
              // @ts-expect-error Schedules R8: builds ScheduleMetadata; delete when built
              send: E.Keyed.from(({ name, output, key }) => {
                expectTypeOf(name).toEqualTypeOf<"keyed">();
                expectTypeOf(key).toEqualTypeOf<{ readonly id: string }>();
                // @ts-expect-error Schedules R8: builds ScheduleMetadataOutput; delete when built
                expectTypeOf(output).toEqualTypeOf<number>();

                return { id: key.id, n: output };
              }),
            },
          },
        },
      },
    }));
  });

  it("refuses wrong literal schedule name and wrong method on typed Schedule output", () => {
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
    ).toEqualTypeOf<Machine<typeof TimedClean>>();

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
                // @ts-expect-error Schedules R8: ScheduleMetadata adds literal name; delete when built
                send: E.Exact.from(({ name, attempt }) => ({ name, count: attempt })),
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof NamedCheck>>();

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
                // FLOW_STATE_ALLOW_UNKNOWN: current erased ScheduleMetadata output shape
                expectTypeOf(output).toEqualTypeOf<unknown>();
                // @ts-expect-error Schedules R8: Schedule.spaced output is number, not string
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
    ).toEqualTypeOf<Machine<typeof TimedClean>>();
  });
});
