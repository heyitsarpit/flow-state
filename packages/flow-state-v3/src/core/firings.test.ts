import { Option, Schedule, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { definition } from "../definition.ts";
import { Flow } from "../flow.ts";
import { machine } from "../machine.ts";
import { compiledOf } from "../compiled-of.ts";
import { makeFreezer } from "./frozen.ts";
import { Input } from "./input.ts";
import { Life } from "./life.ts";
import { step } from "./step.ts";
import { Arming, timersIn } from "./timers.ts";
import { actorKey, emptyWorld, Mail, trackOf } from "./world.ts";

const Clock = definition({
  id: "Firings/Clock",
  states: ["ON"],
  events: {},
  internalEvents: { Ticked: {} },
  memory: { ticks: Flow.initial(Schema.Number, 0) },
  schedules: { tick: {} },
});

const ClockMachine = machine(Clock, ({ S, E }) => ({
  default: S.ON,
  states: {
    ON: {
      on: { Ticked: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) } },
      schedules: {
        tick: { schedule: Schedule.spaced("1 second"), send: E.Ticked, armOn: [Flow.entry] },
      },
    },
  },
}));

const clock = { machine: "Firings/Clock", name: "c" };

describe("a firing is served once per step (Turn R17)", () => {
  // No Story queues one step's firing twice since the one host wake: the mailbox is set by hand.
  it("Turn R17: a firing queued twice for one step fires once; the second finds the next step not yet due", () => {
    const machines = new Map([[clock.machine, compiledOf(ClockMachine)]]);

    const stepped = (now: number) => ({
      now,
      seed: "0",
      repairSlots: 4,
      admit: makeFreezer(),
      step: ({ attempt }: { readonly attempt: number }) =>
        Option.some({ ms: 1000 * attempt, output: undefined }),
    });

    const open = { ...emptyWorld(false), life: Life.Open() };

    const ensured = step(
      machines,
      open,
      Input.Ensure({
        actor: clock,
        use: Option.some("story"),
        start: "create",
        wiring: Option.none(),
      }),
      stepped(0),
    ).world;

    const incarnation = Option.getOrThrow(
      Option.fromUndefinedOr(ensured.incarnations.get(actorKey(clock))),
    );

    const armed = [...incarnation.schedules.values()]
      .flatMap(timersIn)
      .flatMap((t) => (Arming.$is("Armed")(t.arming) ? [t.arming.run.arming] : []));

    const arming = Option.getOrThrow(Option.fromUndefinedOr(armed[0]));

    const firing = Mail.Firing({
      actor: clock,
      incarnation: incarnation.id,
      scope: Option.none(),
      schedule: "tick",
      track: trackOf("tick", Option.none()),
      arming,
    });

    const queued = { ...ensured, mail: new Map([[actorKey(clock), [firing, firing]]]) };
    const served = step(machines, queued, Input.Serve(), stepped(1000)).world;

    expect(served.incarnations.get(actorKey(clock))?.memory["ticks"]).toBe(1);
  });
});
